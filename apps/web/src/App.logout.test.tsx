// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import App from "./App";
import { renderWithQueryClient } from "@/test/query";
import { sr } from "@/i18n/locales/sr";
import "@/i18n";

// The shell and dashboard are not under test here; keep their requests out.
vi.mock("@/components/layout/AppShell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/CommandPalette", () => ({ CommandPalette: () => null }));
vi.mock("@/pages/DashboardPage", () => ({ default: () => <p>Kontrolna tabla</p> }));

const strings = sr.auth;
const prompt = sr.logoutPrompt;

function stubApi(overrides: Record<string, unknown> = {}) {
  const logout = vi.fn(async () => undefined);
  vi.stubGlobal("api", {
    getBackendStatus: vi.fn(async () => ({ ready: true })),
    getCurrentSession: vi.fn(async () => ({ success: false })),
    getAppVersion: vi.fn(async () => "1.0.0"),
    login: vi.fn(async () => ({ success: true, user: { id: "u-1", username: "admin", role: "admin" } })),
    logout,
    getPublicOrganization: vi.fn(async (slug: string) =>
      slug === "demo" ? { slug: "demo", name: "Demo Štamparija", logoVersion: null } : null,
    ),
    getPublicOrganizationLogoUrl: vi.fn(() => ""),
    getSettings: vi.fn(async () => ({})),
    ...overrides,
  });
  return logout;
}

async function signIn(): Promise<void> {
  await userEvent.type(await screen.findByLabelText(strings.organization), "demo");
  await userEvent.click(screen.getByRole("button", { name: strings.continue }));
  await userEvent.type(await screen.findByLabelText(strings.username), "admin");
  await userEvent.type(screen.getByLabelText(strings.password), "admin123");
  await userEvent.click(screen.getByRole("button", { name: strings.submit }));
  await screen.findByText("Kontrolna tabla", undefined, { timeout: 5000 });
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("App signing out with the Back button", () => {
  it("asks first, and stays signed in on request", async () => {
    const logout = stubApi();
    renderWithQueryClient(<App />);
    await signIn();

    // Back from the first page lands on the organization picker.
    window.history.back();
    expect(await screen.findByText(prompt.title, undefined, { timeout: 5000 })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: prompt.stay }));
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(screen.queryByText(prompt.title)).not.toBeInTheDocument();
    expect(screen.getByText("Kontrolna tabla")).toBeInTheDocument();
    expect(logout).not.toHaveBeenCalled();

    // Asked again on the next Back press, since the history is unchanged.
    window.history.back();
    expect(await screen.findByText(prompt.title, undefined, { timeout: 5000 })).toBeInTheDocument();
  });

  it("signs out when confirmed", async () => {
    const logout = stubApi();
    renderWithQueryClient(<App />);
    await signIn();

    window.history.back();
    await userEvent.click(await screen.findByRole("button", { name: prompt.confirm }));

    await waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
    expect(await screen.findByLabelText(strings.username)).toBeInTheDocument();
  });
});
