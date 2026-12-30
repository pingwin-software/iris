import { afterEach, describe, expect, it, vi } from "vitest";
import type { CatalogItem } from "@/types/catalog";
import type { InvoiceLineItem, WorkOrder } from "@/types/work-order";
import { groupSpecialItems, moveSpecialItemToCatalog, specialItemPath } from "./special-items";

function line(id: string, overrides: Partial<InvoiceLineItem> = {}): InvoiceLineItem {
  return {
    id,
    kind: "service",
    description: "Montaža",
    quantity: 2,
    unit: "kom",
    unitPrice: 100,
    unitCost: null,
    catalogItemId: null,
    ...overrides,
  };
}

function order(id: string, lineItems: InvoiceLineItem[], status = "new"): WorkOrder {
  return {
    id,
    orderNumber: `RN-${id}`,
    clientName: "Kupac",
    status,
    issueDate: `2026-12-0${id}`,
    billingDocumentType: "invoice",
    invoiceDraft: { lineItems },
  } as unknown as WorkOrder;
}

const created = { id: "new-item", name: "Montaža", kind: "service", salePrice: 90 } as CatalogItem;

const input = { name: "Montaža", unit: "kom", salePrice: 100, purchasePrice: null, taxGroup: "DJ" };

function stubApi(orders: WorkOrder[], catalog: CatalogItem[] = []) {
  const api = {
    getCatalogItems: vi.fn().mockResolvedValue({ items: catalog, total: catalog.length }),
    createCatalogItem: vi.fn().mockResolvedValue(created),
    getWorkOrderById: vi.fn(async (id: string) => orders.find((o) => o.id === id) ?? null),
    updateWorkOrder: vi.fn().mockResolvedValue(orders[0]),
  };
  vi.stubGlobal("window", { api });
  return api;
}

afterEach(() => vi.unstubAllGlobals());

describe("specialItemPath", () => {
  it("carries any name safely", () => {
    const path = specialItemPath("goods", "  Kutija **50%**  / A&B ")!;
    const params = new URLSearchParams(path.split("?")[1]);
    expect(params.get("name")).toBe("Kutija 50% / A&B");
    expect(params.get("kind")).toBe("goods");
  });

  it("has no page for a line without a name", () => {
    expect(specialItemPath("service", "  ")).toBeNull();
  });
});

describe("groupSpecialItems", () => {
  it("joins one name across orders and leaves catalog lines out", () => {
    const [group, ...rest] = groupSpecialItems([
      order("2", [line("a", { unitCost: 40 }), line("b", { catalogItemId: "c1" })]),
      order("1", [line("a", { description: "**montaža** " })]),
      order("3", [line("a", { unitCost: 10 })], "cancelled"),
    ]);
    expect(rest).toHaveLength(0);
    expect(group.item).toMatchObject({ orderCount: 3, revenue: 400, profit: 120, uncostedLines: 1 });
    expect(group.uses).toHaveLength(3);
  });
});

describe("moveSpecialItemToCatalog", () => {
  it("creates the item and links only its lines, with their prices untouched", async () => {
    const orders = [order("1", [line("a"), line("b", { description: "Drugo" })])];
    const api = stubApi(orders);
    const result = await moveSpecialItemToCatalog(groupSpecialItems(orders)[0], input);
    expect(result).toEqual({ item: created, failed: [] });
    expect(api.updateWorkOrder).toHaveBeenCalledWith("1", {
      invoiceDraft: {
        lineItems: [
          expect.objectContaining({ id: "a", catalogItemId: "new-item", unitPrice: 100 }),
          expect.objectContaining({ id: "b", catalogItemId: null }),
        ],
      },
    });
  });

  it("reuses an item of the same name", async () => {
    const orders = [order("1", [line("a")])];
    const api = stubApi(orders, [{ ...created, id: "old" }]);
    const result = await moveSpecialItemToCatalog(groupSpecialItems(orders)[0], input);
    expect(api.createCatalogItem).not.toHaveBeenCalled();
    expect(result.item.id).toBe("old");
  });

  it("reports the orders it could not link and still does the others", async () => {
    const orders = [order("1", [line("a")]), order("2", [line("a")])];
    const api = stubApi(orders);
    api.updateWorkOrder.mockRejectedValueOnce(new Error("locked"));
    const result = await moveSpecialItemToCatalog(groupSpecialItems(orders)[0], input);
    expect(result.failed).toEqual(["RN-1"]);
    expect(api.updateWorkOrder).toHaveBeenCalledTimes(2);
  });
});
