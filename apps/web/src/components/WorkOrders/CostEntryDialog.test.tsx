// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import "@/i18n";
import type { WorkOrder } from "@/types/work-order";
import { CostEntryDialog } from "./CostEntryDialog";

const base = { kind: "service", quantity: 1, unit: "kom", unitPrice: 500, catalogItemId: null };
const order = {
  id: "9",
  orderNumber: "RN-9",
  clientName: "Kupac",
  invoiceDraft: {
    paidAt: null,
    lineItems: [
      { ...base, id: "a", description: "Štampa", unitCost: 200 },
      { ...base, id: "b", description: "Laminacija", unitCost: null },
    ],
  },
} as unknown as WorkOrder;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("asks only for the missing cost, starts in its field and saves that order", async () => {
  const updateWorkOrder = vi.fn().mockResolvedValue(order);
  vi.stubGlobal("api", { updateWorkOrder });
  const onSaved = vi.fn();
  const onClose = vi.fn();
  const user = userEvent.setup();
  render(<CostEntryDialog order={order} onClose={onClose} onSaved={onSaved} />);

  const fields = screen.getAllByRole("textbox");
  expect(fields).toHaveLength(1);
  await waitFor(() => expect(fields[0]).toHaveFocus());
  // Enter in the last field reaches the save button, Enter again saves.
  await user.keyboard("120,5{Enter}{Enter}");

  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(order));
  expect(updateWorkOrder).toHaveBeenCalledWith("9", {
    invoiceDraft: {
      paidAt: null,
      lineItems: [
        expect.objectContaining({ id: "a", unitCost: 200 }),
        expect.objectContaining({ id: "b", unitCost: 120.5 }),
      ],
    },
  });
  expect(onClose).toHaveBeenCalled();
});
