// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import "@/i18n";
import { defaultPrintLayout } from "@/lib/print-layout";
import { makeWorkOrder } from "@/test/work-order-factory";
import type { PrintLayout } from "@/types/settings";

const organization = vi.hoisted(() => ({
  printLayout: null as unknown,
}));

vi.mock("@/hooks/useOrganization", async () => {
  const settings = await import("@/types/settings");
  return {
    useOrganization: () => ({
      // Every section off: a stored layout, not these flags, decides what a
      // grid sheet shows.
      pdfSections: {
        delivery: false,
        billing: false,
        shippingAddress: false,
        completion: false,
        signatures: false,
      },
      billingDefaults: settings.DEFAULT_BILLING_DEFAULTS,
      printItemColumns: settings.DEFAULT_PRINT_ITEM_COLUMNS,
      printLayout: organization.printLayout,
    }),
  };
});
vi.mock("@/hooks/useEnumValues", () => ({
  useEnumValues: () => ({ values: [] }),
}));

const { WorkOrderPrintSheet } = await import("./WorkOrderPrintSheet");

const order = makeWorkOrder({
  clientName: "Grafika Test",
  jobDescription: "Vizit karte **4/4**",
  note: "Zvati pre isporuke",
  executedBy: "Marko",
});

const without = (layout: PrintLayout, ...ids: string[]): PrintLayout => ({
  ...layout,
  blocks: layout.blocks.filter((block) => !ids.includes(block.id)),
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  organization.printLayout = null;
});

describe("WorkOrderPrintSheet with a stored layout", () => {
  it("draws one box per block, placed like the PDF template places it", () => {
    const layout = defaultPrintLayout();
    const { container } = render(<WorkOrderPrintSheet order={order} layout={layout} />);

    expect(container.querySelector(".work-order-print-sheet")).toHaveClass(
      "work-order-print-sheet-grid",
    );
    const blocks = [
      ...container.querySelectorAll<HTMLElement>(
        ".work-order-print-grid > .work-order-print-block",
      ),
    ];
    expect(blocks.map((block) => block.dataset.block)).toEqual(
      layout.blocks.map((block) => block.id),
    );
    const items = container.querySelector<HTMLElement>('[data-block="items"]')!;
    expect(items).toHaveClass("work-order-print-block-items");
    expect(items.style.gridColumn).toBe("1 / span 9");
    expect(items.style.gridRow).toBe("6 / span 10");
    // The built-in sheet's wrappers are gone.
    expect(container.querySelector(".work-order-print-top-grid")).toBeNull();
    expect(container.querySelector(".work-order-print-delivery-box")).toBeNull();
  });

  it("fills the blocks with the order", () => {
    const { container } = render(
      <WorkOrderPrintSheet order={order} layout={defaultPrintLayout()} />,
    );
    const block = (id: string) => container.querySelector<HTMLElement>(`[data-block="${id}"]`)!;

    expect(block("client")).toHaveTextContent("GRAFIKA TEST");
    expect(block("description").querySelector("strong")).toHaveTextContent("4/4");
    expect(block("note")).toHaveTextContent("Zvati pre isporuke");
    expect(block("signature")).toHaveTextContent("Marko");
    expect(block("delivery").querySelectorAll(".work-order-print-check-row").length).toBeGreaterThan(5);
    expect(block("billing").querySelectorAll(".work-order-print-billing-row").length).toBeGreaterThan(0);
    // Every block the fit pass shrinks marks its content.
    for (const id of ["client", "issueDate", "description", "items", "delivery", "note"]) {
      expect(block(id).querySelector("[data-print-fit]"), id).not.toBeNull();
    }
  });

  it("leaves out the blocks the layout does not list", () => {
    const { container } = render(
      <WorkOrderPrintSheet
        order={order}
        layout={without(defaultPrintLayout(), "delivery", "signature", "billing")}
      />,
    );
    expect(container.querySelector('[data-block="delivery"]')).toBeNull();
    expect(container.querySelector('[data-block="signature"]')).toBeNull();
    expect(container.querySelector('[data-block="billing"]')).toBeNull();
    expect(container.querySelectorAll(".work-order-print-check-row")).toHaveLength(0);
    expect(container.querySelector('[data-block="note"]')).not.toBeNull();
  });

  it("keeps the box and label of an empty optional block", () => {
    const { container } = render(
      <WorkOrderPrintSheet
        order={makeWorkOrder({ note: null })}
        layout={defaultPrintLayout()}
      />,
    );
    const block = (id: string) => container.querySelector<HTMLElement>(`[data-block="${id}"]`)!;
    expect(block("finishing").querySelector(".work-order-print-label")).toHaveTextContent("DORADA");
    expect(block("parcels").querySelector(".work-order-print-label")).toHaveTextContent("PAKETI");
    expect(block("shippingAddress").querySelector(".work-order-print-label")).not.toBeNull();
    expect(block("note").querySelector(".work-order-print-label")).toHaveTextContent("NAPOMENA");
  });

  it("uses the organization's layout when no prop is given, and the prop wins", () => {
    organization.printLayout = without(defaultPrintLayout(), "signature");
    const fromSettings = render(<WorkOrderPrintSheet order={order} />);
    expect(fromSettings.container.querySelector(".work-order-print-grid")).not.toBeNull();
    expect(fromSettings.container.querySelector('[data-block="signature"]')).toBeNull();
    fromSettings.unmount();

    const overridden = render(<WorkOrderPrintSheet order={order} layout={null} />);
    expect(overridden.container.querySelector(".work-order-print-grid")).toBeNull();
    expect(overridden.container.querySelector(".work-order-print-top-grid")).not.toBeNull();
  });

  it("fits the text again when the page goes to print", () => {
    // On screen the sheet is hidden and measures nothing; its boxes only get
    // their size once the print styles apply.
    let printing = false;
    const listeners = new Set<() => void>();
    const removed: string[] = [];
    vi.stubGlobal(
      "matchMedia",
      (query: string) => ({
        matches: false,
        media: query,
        addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (type: string, listener: () => void) => {
          removed.push(type);
          listeners.delete(listener);
        },
      }),
    );
    vi.spyOn(window, "getComputedStyle").mockReturnValue({
      fontSize: "20px",
    } as CSSStyleDeclaration);
    const fitOf = (el: HTMLElement) => el.querySelector<HTMLElement>("[data-print-fit]");
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (!printing) return 0;
      const size = parseFloat(fitOf(this)?.style.fontSize || "20");
      return size > 15 ? 200 : 100;
    });

    const { container, unmount } = render(
      <WorkOrderPrintSheet order={order} layout={defaultPrintLayout()} />,
    );
    const note = fitOf(container.querySelector<HTMLElement>('[data-block="note"]')!)!;
    expect(note.style.fontSize).toBe("");
    expect(listeners.size).toBe(1);

    printing = true;
    listeners.forEach((listener) => listener());
    expect(note.style.fontSize).toBe("15px");

    unmount();
    expect(removed).toEqual(["change"]);
    expect(listeners.size).toBe(0);
  });

  // Makes the given blocks taller than their box whatever the font size.
  const overflowBlocks = (...ids: string[]): void => {
    vi.spyOn(window, "getComputedStyle").mockReturnValue({
      fontSize: "20px",
    } as CSSStyleDeclaration);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return ids.includes(this.dataset.block ?? "") ? 500 : 100;
    });
  };
  const marked = (container: HTMLElement): string[] =>
    Array.from(container.querySelectorAll<HTMLElement>("[data-overflow]")).map(
      (block) => block.dataset.block ?? "",
    );

  it("gives every block that can continue a marker, and no other", () => {
    const { container } = render(
      <WorkOrderPrintSheet order={order} layout={defaultPrintLayout()} />,
    );
    const markerOf = (id: string) =>
      container.querySelector(`[data-block="${id}"] > .work-order-print-more`);
    for (const id of [
      "client",
      "description",
      "billing",
      "finishing",
      "parcels",
      "delivery",
      "note",
      "shippingAddress",
    ]) {
      expect(markerOf(id), id).toHaveTextContent("NASTAVAK NA SLEDEĆOJ STRANI →");
    }
    for (const id of ["issueDate", "completionDate", "items", "signature"]) {
      expect(markerOf(id), id).toBeNull();
    }
    expect(marked(container)).toEqual([]);
    expect(container.querySelector(".work-order-print-continuation")).toBeNull();
  });

  it("prints a block that does not fit in full on a continuation page", () => {
    overflowBlocks("note", "description");
    const { container } = render(
      <WorkOrderPrintSheet order={order} layout={defaultPrintLayout()} />,
    );
    // Marked in the order of the sheet, whatever order they were found in.
    expect(marked(container)).toEqual(["description", "note"]);
    const continuation = container.querySelector<HTMLElement>(
      ".work-order-print-continuation",
    )!;
    expect(
      continuation.querySelector(".work-order-print-continuation-title"),
    ).toHaveTextContent(`RADNI NALOG ${order.orderNumber}NASTAVAK`);
    const sections = Array.from(
      continuation.querySelectorAll<HTMLElement>(".work-order-print-continuation-section"),
    );
    expect(sections.map((section) => section.dataset.block)).toEqual(["description", "note"]);
    expect(
      sections[0].querySelector(".work-order-print-continuation-heading"),
    ).toHaveTextContent("OPIS POSLA");
    expect(sections[0].querySelector("strong")).toHaveTextContent("4/4");
    expect(sections[1]).toHaveTextContent("Zvati pre isporuke");
    expect(sections[1].querySelector(".work-order-print-more")).toBeNull();
    // The copy is not a block of the grid: the fit pass leaves it alone.
    expect(
      sections[1].querySelector<HTMLElement>(".work-order-print-block-content")!.style.fontSize,
    ).toBe("");
  });

  it("adds the continuation page when the hidden sheet goes to print", () => {
    const listeners = new Set<() => void>();
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    }));
    // Hidden on screen: every box measures nothing.
    const { container } = render(
      <WorkOrderPrintSheet order={order} layout={defaultPrintLayout()} />,
    );
    expect(container.querySelector(".work-order-print-continuation")).toBeNull();
    overflowBlocks("note");
    listeners.forEach((listener) => listener());
    // In the document at once: the browser lays the pages out right after.
    expect(marked(container)).toEqual(["note"]);
    expect(
      container.querySelector(".work-order-print-continuation-section"),
    ).toHaveTextContent("Zvati pre isporuke");
  });

  it("only marks the block in the editor's preview, which shows one page", () => {
    overflowBlocks("note");
    const { container } = render(
      <WorkOrderPrintSheet order={order} layout={defaultPrintLayout()} screen />,
    );
    expect(marked(container)).toEqual(["note"]);
    expect(container.querySelector(".work-order-print-continuation")).toBeNull();
  });

  it("drops the marker and the page once the content fits again", () => {
    overflowBlocks("note");
    const view = render(<WorkOrderPrintSheet order={order} layout={defaultPrintLayout()} />);
    expect(marked(view.container)).toEqual(["note"]);
    vi.restoreAllMocks();
    view.rerender(
      <WorkOrderPrintSheet order={{ ...order, note: "Kratko" }} layout={defaultPrintLayout()} />,
    );
    expect(marked(view.container)).toEqual([]);
    expect(view.container.querySelector(".work-order-print-continuation")).toBeNull();
  });

  it("draws the tick of a checked box instead of typing a letter", () => {
    const ticked = {
      ...order,
      billingDocumentType: "invoice" as const,
      shipping: { ...order.shipping, deliveryMethod: "pickup" as const, drivesOut: true },
    };
    const { container } = render(
      <WorkOrderPrintSheet order={ticked} layout={defaultPrintLayout()} />,
    );
    const boxes = Array.from(
      container.querySelectorAll<HTMLElement>(
        ".work-order-print-checkbox, .work-order-print-mark",
      ),
    );
    expect(boxes.length).toBeGreaterThan(3);
    // VOZI SE, LIČNO and FAKTURA; the same markup as the PDF's "cross".
    const drawn = boxes.filter((box) => box.querySelector("svg.work-order-print-cross"));
    expect(drawn).toHaveLength(3);
    expect(drawn[0].querySelector("svg")).toHaveAttribute("viewBox", "0 0 10 10");
    expect(drawn[0].querySelector("path")).toHaveAttribute(
      "d",
      "M1.6 1.6 8.4 8.4M8.4 1.6 1.6 8.4",
    );
    boxes.forEach((box) => expect(box.textContent).toBe(""));
  });

  it("never continues a single value", () => {
    overflowBlocks("issueDate", "signature");
    const { container } = render(
      <WorkOrderPrintSheet order={order} layout={defaultPrintLayout()} />,
    );
    expect(marked(container)).toEqual([]);
    expect(container.querySelector(".work-order-print-continuation")).toBeNull();
  });

  describe("Stavke that do not fit", () => {
    const manyItems = makeWorkOrder({
      clientName: "Grafika Test",
      invoiceDraft: {
        ...makeWorkOrder().invoiceDraft,
        lineItems: Array.from({ length: 7 }, (_, index) => ({
          id: `line-${index + 1}`,
          kind: "goods" as const,
          description: `Stavka **${index + 1}**`,
          quantity: 10,
          unit: "kom",
          unitPrice: 5,
        })),
      },
    });
    // A Stavke panel that holds `fits` rows: each visible row adds to its
    // height, and so does the note that says how many rows moved.
    // The blocks named in `cut` never fit.
    const roomFor = (fits: number, ...cut: string[]): void => {
      vi.spyOn(window, "getComputedStyle").mockReturnValue({
        fontSize: "20px",
      } as CSSStyleDeclaration);
      vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(100);
      vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (
        this: HTMLElement,
      ) {
        const rows = this.querySelectorAll("tbody > tr:not([hidden])").length;
        const isItems =
          this.dataset.block === "items" || this.classList.contains("work-order-print-job-items");
        if (cut.includes(this.dataset.block ?? "")) return 500;
        return isItems && rows > fits ? 500 : 100;
      });
    };
    const firstPageRows = (container: HTMLElement): string[] =>
      Array.from(
        container.querySelectorAll<HTMLElement>(
          ".work-order-print-sheet tbody > tr:not([hidden]) .work-order-print-item-number",
        ),
      ).map((cell) => cell.textContent ?? "");
    const note = (container: HTMLElement): HTMLElement =>
      container.querySelector<HTMLElement>(".work-order-print-items-continued")!;

    it("moves the rows that do not fit to the continuation page", () => {
      roomFor(3);
      const { container } = render(
        <WorkOrderPrintSheet order={manyItems} layout={defaultPrintLayout()} />,
      );
      expect(firstPageRows(container)).toEqual(["1.", "2.", "3."]);
      expect(note(container)).not.toHaveAttribute("hidden");
      expect(note(container)).toHaveTextContent("NASTAVAK NA SLEDEĆOJ STRANI: JOŠ 4 STAVKE →");
      const continuation = container.querySelector<HTMLElement>(
        ".work-order-print-continuation",
      )!;
      // Stavke alone: the page is named after them and needs no heading.
      expect(
        continuation.querySelector(".work-order-print-continuation-title"),
      ).toHaveTextContent(`RADNI NALOG ${manyItems.orderNumber}STAVKE (NASTAVAK)`);
      expect(continuation.querySelector(".work-order-print-continuation-heading")).toBeNull();
      expect(
        Array.from(continuation.querySelectorAll(".work-order-print-item-number")).map(
          (cell) => cell.textContent,
        ),
      ).toEqual(["4.", "5.", "6.", "7."]);
      expect(continuation.querySelector("tbody strong")).toHaveTextContent("4");
      expect(continuation.querySelectorAll("thead th").length).toBeGreaterThan(1);
    });

    it("takes its place among the other blocks, in the order of the sheet", () => {
      roomFor(3, "note", "description");
      const { container } = render(
        <WorkOrderPrintSheet
          order={{ ...manyItems, note: "Zvati pre isporuke" }}
          layout={defaultPrintLayout()}
        />,
      );
      const sections = Array.from(
        container.querySelectorAll<HTMLElement>(".work-order-print-continuation-section"),
      );
      expect(sections.map((section) => section.dataset.block)).toEqual([
        "description",
        "items",
        "note",
      ]);
      expect(
        sections[1].querySelector(".work-order-print-continuation-heading"),
      ).toHaveTextContent("STAVKE");
      expect(
        container.querySelector(".work-order-print-continuation-title"),
      ).toHaveTextContent(`RADNI NALOG ${manyItems.orderNumber}NASTAVAK`);
    });

    it("shows the rows again when they fit", () => {
      roomFor(3);
      const view = render(
        <WorkOrderPrintSheet order={manyItems} layout={defaultPrintLayout()} />,
      );
      expect(firstPageRows(view.container)).toHaveLength(3);
      vi.restoreAllMocks();
      view.rerender(<WorkOrderPrintSheet order={manyItems} layout={defaultPrintLayout()} />);
      expect(firstPageRows(view.container)).toHaveLength(7);
      expect(note(view.container)).toHaveAttribute("hidden");
      expect(view.container.querySelector(".work-order-print-continuation")).toBeNull();
    });

    it("hides the rows in the editor's preview too, which stays one page", () => {
      roomFor(2);
      const { container } = render(
        <WorkOrderPrintSheet order={manyItems} layout={defaultPrintLayout()} screen />,
      );
      expect(firstPageRows(container)).toEqual(["1.", "2."]);
      expect(note(container)).toHaveTextContent("JOŠ 5 STAVKI →");
      expect(container.querySelector(".work-order-print-continuation")).toBeNull();
    });

    it("keeps one row on the first page however small the panel", () => {
      roomFor(0);
      const { container } = render(
        <WorkOrderPrintSheet order={manyItems} layout={defaultPrintLayout()} />,
      );
      expect(firstPageRows(container)).toEqual(["1."]);
      expect(note(container)).toHaveTextContent("JOŠ 6 STAVKI →");
    });

    it("does the same on the built-in sheet", () => {
      roomFor(5);
      const { container } = render(<WorkOrderPrintSheet order={manyItems} />);
      expect(container.querySelector(".work-order-print-grid")).toBeNull();
      expect(firstPageRows(container)).toEqual(["1.", "2.", "3.", "4.", "5."]);
      expect(note(container)).toHaveTextContent("JOŠ 2 STAVKE →");
      expect(
        container.querySelector(".work-order-print-continuation-title"),
      ).toHaveTextContent("STAVKE (NASTAVAK)");
      expect(
        Array.from(
          container.querySelectorAll(
            ".work-order-print-continuation .work-order-print-item-number",
          ),
        ).map((cell) => cell.textContent),
      ).toEqual(["6.", "7."]);
    });
  });

  it("shows itself on screen only when asked", () => {
    const hidden = render(<WorkOrderPrintSheet order={order} layout={defaultPrintLayout()} />);
    expect(hidden.container.querySelector(".work-order-print-sheet")).not.toHaveClass(
      "work-order-print-sheet-screen",
    );
    hidden.unmount();
    const shown = render(
      <WorkOrderPrintSheet order={order} layout={defaultPrintLayout()} screen />,
    );
    expect(shown.container.querySelector(".work-order-print-sheet")).toHaveClass(
      "work-order-print-sheet-screen",
    );
  });

  it("keeps the built-in sheet while no layout is stored", () => {
    const { container } = render(<WorkOrderPrintSheet order={order} />);
    expect(container.querySelector(".work-order-print-sheet")).not.toHaveClass(
      "work-order-print-sheet-grid",
    );
    expect(container.querySelector(".work-order-print-grid")).toBeNull();
    expect(container.querySelector(".work-order-print-top-grid")).not.toBeNull();
  });
});
