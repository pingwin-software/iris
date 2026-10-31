// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { PlatformConsole } from "./PlatformConsole";
import { sr } from "@/i18n/locales/sr";
import "@/i18n";

const prompt = sr.logoutPrompt;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Organization picker → Backoffice, the way the hidden gesture gets there. */
function renderConsole(signedIn: boolean) {
  const platformLogout = vi.fn(async () => undefined);
  vi.stubGlobal("api", {
    getPlatformSession: vi.fn(async () =>
      signedIn
        ? { success: true, admin: { username: "ops", role: "superadmin", twoFactorEnabled: true } }
        : { success: false },
    ),
    getPlatformMetrics: vi.fn(() => new Promise(() => undefined)),
    platformLogout,
  });
  const router = createMemoryRouter(
    [
      { path: "/backoffice/*", element: <PlatformConsole /> },
      { path: "*", element: <p>Organizacija</p> },
    ],
    { initialEntries: ["/login", "/backoffice"], initialIndex: 1 },
  );
  render(<RouterProvider router={router} />);
  return { router, platformLogout };
}

describe("PlatformConsole leaving the Backoffice", () => {
  it("asks before the Back button leaves a signed-in Backoffice, and stays on request", async () => {
    const { router, platformLogout } = renderConsole(true);
    await screen.findByRole("button", { name: sr.platform.menu.open });

    await act(() => router.navigate(-1));
    expect(await screen.findByText(prompt.title)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: prompt.stay }));
    await waitFor(() => expect(screen.queryByText(prompt.title)).not.toBeInTheDocument());
    expect(router.state.location.pathname).toBe("/backoffice");
    expect(platformLogout).not.toHaveBeenCalled();
  });

  it("signs out before letting the navigation through", async () => {
    const { router, platformLogout } = renderConsole(true);
    await screen.findByRole("button", { name: sr.platform.menu.open });

    await act(() => router.navigate(-1));
    await userEvent.click(await screen.findByRole("button", { name: prompt.confirm }));

    expect(platformLogout).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Organizacija")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");
  });

  it("lets a signed-out visitor leave without asking", async () => {
    const { router } = renderConsole(false);
    await screen.findByLabelText(sr.platform.login.username);

    await act(() => router.navigate(-1));
    expect(await screen.findByText("Organizacija")).toBeInTheDocument();
    expect(screen.queryByText(prompt.title)).not.toBeInTheDocument();
  });
});
