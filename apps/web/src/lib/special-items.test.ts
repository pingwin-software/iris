import { describe, expect, it } from "vitest";
import type { CatalogItem } from "@/types/catalog";
import type { InvoiceLineItem, WorkOrder } from "@/types/work-order";
import { catalogItemUsage, linkSpecialLines, type SpecialItemCatalog } from "./special-items";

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

function order(id: string, lineItems: InvoiceLineItem[], overrides: Partial<WorkOrder> = {}): WorkOrder {
  return {
    id,
    orderNumber: `RN-${id}`,
    clientName: "Kupac",
    status: "new",
    issueDate: `2026-12-0${id}`,
    billingDocumentType: "invoice",
    invoiceDraft: { lineItems },
    ...overrides,
  } as unknown as WorkOrder;
}

function catalogOf(items: CatalogItem[], usedElsewhere = false): SpecialItemCatalog {
  return {
    items: () => items,
    create: (input) => {
      const item = { ...input, id: `s${items.length + 1}`, code: "" };
      items.push(item);
      return item;
    },
    update: (id, changes) => {
      const index = items.findIndex((item) => item.id === id);
      items[index] = { ...items[index], ...changes };
    },
    usedElsewhere: () => usedElsewhere,
  };
}

describe("catalogItemUsage", () => {
  it("sums the item's lines and leaves cancelled orders out of the totals", () => {
    const usage = catalogItemUsage(
      [
        order("3", [line("a", { catalogItemId: "c1", unitCost: 40 }), line("b")]),
        order("2", [line("a", { catalogItemId: "c1" })]),
        order("1", [line("a", { catalogItemId: "c1", unitCost: 10 })], { status: "cancelled" }),
      ],
      "c1",
    );
    expect(usage).toMatchObject({ orderCount: 3, revenue: 400, profit: 120, uncostedLines: 1, lastUnitCost: 40 });
    expect(usage.uses).toHaveLength(3);
  });
});

describe("linkSpecialLines", () => {
  it("adds one special item for the same name and takes PDV out of otkup goods", () => {
    const items: CatalogItem[] = [];
    const goods = { kind: "goods", description: "Ram", unitPrice: 120 } as const;
    const linked = linkSpecialLines(
      catalogOf(items),
      order("1", [line("a", goods), line("b", { ...goods, description: " **RAM** " }), line("c", { description: " " })], {
        billingDocumentType: "cashCollection",
      }),
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ name: "Ram", kind: "article", salePrice: 100, isSpecial: true });
    expect(linked.map((entry) => entry.catalogItemId)).toEqual(["s1", "s1", null]);
  });

  it("prefers a regular item of the same name", () => {
    const regular = { id: "r", name: "montaža", kind: "service", isActive: true, isSpecial: false } as CatalogItem;
    const items = [regular];
    expect(linkSpecialLines(catalogOf(items), order("1", [line("a")]))[0].catalogItemId).toBe("r");
    expect(items).toHaveLength(1);
  });

  it.each([
    [false, 1],
    [true, 2],
  ])("renames the item with its line unless it is used elsewhere (%s)", (usedElsewhere, count) => {
    const items: CatalogItem[] = [];
    const catalog = catalogOf(items, usedElsewhere);
    const saved = linkSpecialLines(catalog, order("1", [line("a", { description: "Montza" })]));
    linkSpecialLines(catalog, order("1", [{ ...saved[0], description: "Montaža" }]), saved);
    expect(items).toHaveLength(count);
    expect(items.at(-1)!.name).toBe("Montaža");
  });
});
