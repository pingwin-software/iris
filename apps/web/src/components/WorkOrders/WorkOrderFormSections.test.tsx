// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import "@/i18n";
import type { WorkOrder } from "@/types/work-order";
import type { WorkOrderFormValues } from "@/lib/work-orders/validation";

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ currentUser: { username: "admin", role: "admin" } }),
}));
vi.mock("@/hooks/useOrganization", async () => {
  const settings = await import("@/types/settings");
  return {
    useOrganization: () => ({
      billingDefaults: settings.DEFAULT_BILLING_DEFAULTS,
      priorityDefaults: settings.DEFAULT_PRIORITY_DEFAULTS,
      showShippingOptions: true,
    }),
  };
});
vi.mock("@/hooks/useEnumValues", () => ({
  useEnumValues: () => ({
    optionsFor: () => [],
    labelFor: (_field: string, value: string) => value,
  }),
}));
vi.mock("@/components/WorkOrders/WorkOrderPdfPreview", () => ({
  WorkOrderPdfPreview: () => null,
}));

const { WorkOrderForm } = await import("./WorkOrderForm");

const values: WorkOrderFormValues = {
  customerId: null,
  locationId: null,
  clientName: "Firma Doo",
  contactPerson: null,
  jobDescription: "Stampa vizitkarti",
  jobDetails: null,
  billingDocumentType: "invoice",
  billingDocumentNumber: null,
  isPaid: false,
  shipping: {
    deliveryMethod: "pickup",
    drivesOut: false,
    postagePaymentType: null,
    waitForPayment: false,
    hasPackaging: false,
    hasLabeling: false,
    isFragile: false,
    requiresSignature: false,
    hasInsurance: false,
    shippingAddress: null,
    packages: [],
    estimatedPostage: null,
  },
  assignment: { assignedTo: null, priority: "normal" },
  price: 12000,
  note: null,
  issueDate: "2026-05-31",
  proformaDueDate: null,
  dueDate: null,
  issuedBy: "admin",
  executedBy: null,
  internalNotes: [],
  customerNotes: [],
  attachments: [],
  materialUsage: [],
  timeEntries: [],
  invoiceDraft: { status: "draft", invoiceNumber: null, lineItems: [], paidAt: null },
  communication: {
    publicToken: "",
    notificationEmail: null,
    emailNotificationsEnabled: false,
    signedBy: null,
    signedAt: null,
  },
};

beforeEach(() => {
  vi.stubGlobal("api", {
    getCatalogItems: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    getWorkOrderOperators: vi.fn().mockResolvedValue([]),
    getCustomers: vi.fn().mockResolvedValue({ customers: [], total: 0 }),
    getLocations: vi.fn().mockResolvedValue([]),
  });
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => {};
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const special = {
  id: "l1",
  kind: "service",
  description: "Laminacija",
  quantity: 2,
  unit: "kom",
  unitPrice: 25,
  unitCost: 10,
  catalogItemId: null,
};
const order = {
  ...values,
  id: "9",
  orderNumber: "RN-9",
  status: "new",
  createdAt: "2026-05-31T10:00:00Z",
  invoiceDraft: { ...values.invoiceDraft, lineItems: [special] },
} as unknown as WorkOrder;

function section(name: RegExp): HTMLElement {
  // The headings are links with a button role, so they work in the read-only view too.
  return screen.getAllByRole("button", { name }).find((el) => el.hasAttribute("aria-expanded"))!;
}

describe("WorkOrderForm sections and bar", () => {
  it("folds the client while editing and opens it from the bar", async () => {
    render(<WorkOrderForm initialData={order} onSubmit={vi.fn()} onCancel={vi.fn()} />);
    expect(section(/^Klijent/)).toHaveAttribute("aria-expanded", "false");
    expect(section(/^Klijent/)).toHaveTextContent("Firma Doo");
    expect(section(/^Stavke/)).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(screen.getByRole("button", { name: "Klijent" }));
    expect(section(/^Klijent/)).toHaveAttribute("aria-expanded", "true");
  });

  it("saves from the bar without writing a special item to the catalog itself", async () => {
    const createCatalogItem = vi.fn();
    Object.assign(window.api, { createCatalogItem });
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<WorkOrderForm initialData={order} onSubmit={onSubmit} onCancel={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Sačuvaj nalog" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0].invoiceDraft.lineItems[0].catalogItemId).toBeNull();
    expect(createCatalogItem).not.toHaveBeenCalled();
  });

  it("keeps the cost empty when nobody typed one", async () => {
    const uncosted = {
      ...order,
      invoiceDraft: { ...order.invoiceDraft, lineItems: [{ ...special, unitCost: null }] },
    } as unknown as WorkOrder;
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<WorkOrderForm initialData={uncosted} onSubmit={onSubmit} onCancel={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Sačuvaj nalog" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0].invoiceDraft.lineItems[0].unitCost).toBeNull();
  });

  it("opens a folded section that has an error", async () => {
    const onSubmit = vi.fn();
    render(
      <WorkOrderForm
        initialData={{ ...order, clientName: "" }}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    );
    expect(section(/^Klijent/)).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(screen.getByRole("button", { name: "Sačuvaj nalog" }));
    await waitFor(() => expect(section(/^Klijent/)).toHaveAttribute("aria-expanded", "true"));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("keeps a saved special line marked, linked and editable", async () => {
    Object.assign(window.api, {
      getCatalogItemById: vi.fn().mockResolvedValue({ id: "s1", kind: "service", isSpecial: true }),
    });
    const saved = {
      ...order,
      invoiceDraft: { ...order.invoiceDraft, lineItems: [{ ...special, catalogItemId: "s1" }] },
    };
    render(<WorkOrderForm initialData={saved} onSubmit={vi.fn()} onCancel={vi.fn()} />);
    expect(await screen.findByText("Posebno")).toHaveAttribute("href", "/catalog/s1");
    expect(screen.queryByRole("button", { name: /^Izmeni stavku/ })).not.toBeInTheDocument();
  });
});
