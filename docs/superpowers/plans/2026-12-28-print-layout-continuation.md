# Print layout: content that does not fit continues on the next page — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a sheet drawn from an organization's layout, a block whose content does not fit even at the smallest font shows what fits plus a "nastavak" marker, and the whole content of that block prints on the continuation page under the block's heading. Nothing is cut off silently (D-031, step 3 of 3).

**Architecture:** The PDF template (`iris-api/internal/reports/work_order_pdf.go`) is the renderer people print from: the PDF route, the in-app preview and the "Štampaj" button all use its HTML. Its fit script already shrinks every block and already moves surplus Stavke rows to a continuation page. This step adds, for every other block that still overflows after the shrink, a section on that continuation page (the block's heading and its content in full) and trims the block on the first page to whole lines / rows with a marker. The web sheet (`WorkOrderPrintSheet.tsx`: the editor's canvas, and a raw browser print of the order page) cannot rewrite React-owned DOM, so it marks an overflowing block with the same marker laid over the block's last line; it has no continuation page (it has none for Stavke either).

**Tech Stack:** Go `html/template` + inline JS run by chromedp; React 19 + CSS shared between `/* print-grid:start */` and `/* print-grid:end */`.

**Spec:** `docs/superpowers/specs/2026-12-28-print-layout-editor-design.md`, section "Overflow".

## Global Constraints

- `printLayout: null` prints the built-in template untouched: no markup, CSS or script path of the built-in branch changes its output.
- The CSS between the `print-grid` markers stays identical in `work_order_pdf.go` and `apps/web/src/assets/main.css` (`lib/print-grid-css.test.ts`).
- Text on the sheet is Serbian. The marker reads `NASTAVAK NA SLEDEĆOJ STRANI →`; the Stavke note keeps its `…: JOŠ N STAVKI →` form.
- Single-value blocks (`issueDate`, `completionDate`, `signature`) only shrink.
- Stavke keep their behavior: surplus rows move, they are not repeated.
- English code, comments and tests.

## Review Focus

1. A block with one very long unbroken paragraph (no line to drop): the first page still ends on whole words with the marker, and never loops forever.
2. Several blocks overflow at once, Stavke included: the continuation page lists them in sheet order, Stavke in its place, each under its own heading.
3. Nothing overflows: no continuation page, no marker, one page (the common case must not change).
4. Rich text (`**bold**` spans) in a trimmed block: trimming never leaves broken markup, and the continuation shows the bold spans.
5. A layout without a block (switched off) and the built-in branch: the script does not throw on missing elements.

---

### Task 1: The PDF continues every overflowing block

**Files:**
- Modify: `iris-api/internal/reports/work_order_pdf.go` (grid block wrapper gets `data-block-title`; continuation section; script; CSS)
- Modify: `apps/web/src/assets/main.css` (the same CSS inside the `print-grid` markers)
- Test: `iris-api/internal/reports/work_order_grid_test.go`

**Interfaces:**
- Produces: on each grid block wrapper `data-block-title="<heading>"` with: client `KLIJENT`, description `OPIS POSLA`, items `STAVKE`, billing `VRSTA DOKUMENTA`, finishing `DORADA`, parcels `PAKETI`, delivery `NAČIN ISPORUKE`, note `NAPOMENA`, shippingAddress `ADRESA ZA DOSTAVU` (dates and signature: none).
- Produces: marker element `<div class="work-order-print-more">NASTAVAK NA SLEDEĆOJ STRANI →</div>` appended to a trimmed block; the block gets `data-overflow`.
- Produces: continuation sections `<div class="work-order-print-continuation-section" data-block="<id>">` holding `<div class="work-order-print-continuation-heading">` and the block's content in full, in sheet order; the Stavke table is one of them. The title's right side reads `STAVKE (NASTAVAK)` when Stavke is the only section, otherwise `NASTAVAK`.

- [ ] **Step 1: Write the failing tests** in `work_order_grid_test.go`:
  - `TestGridLayoutLongTextContinuesOnNextPage` (replaces `TestGridLayoutLongTextStaysOnOnePage`): Dorada at 2 x 2 with 80 repetitions of a sentence and a Napomena of 150: the PDF has more than 1 page.
  - `TestGridOverflowKeepsWholeContent`: in the browser (`evalPrintSheet`), for the same order: the `finishing` and `note` blocks carry `data-overflow`, each ends with the marker, no text lies outside its block (`textOutsideBlocksJS`), neither block scrolls (`scrollHeight <= clientHeight`), and the continuation has sections `finishing` and `note`, in sheet order, whose text contains the first and the last word of the full text; the title's right side is `NASTAVAK`.
  - `TestGridOverflowOfOneLongParagraph`: a description of one 3000-character paragraph without line breaks in a 4 x 2 block: the block ends with the marker, shows a non-empty prefix of the text, and the continuation holds the full paragraph.
  - `TestGridOverflowKeepsBoldSpans`: a note with `**važno**` in a line that is trimmed away: the continuation contains `<strong>važno</strong>`; the first page block contains no unclosed markup (its `innerHTML` parses to the same string).
  - `TestGridOverflowWithStavke`: 60 line items plus the long Dorada: sections `items` and `finishing` appear in sheet order and the Stavke note still says how many rows moved.
  - `TestGridNothingOverflowsOnePage`: the ordinary order of `TestGridLayoutMinimumBlocksCutNothing` on the default layout: no `[data-overflow]`, continuation hidden, PDF has 1 page.
  - `TestNilLayoutKeepsBuiltInMarkup` gains: the built-in sheet has no `data-block-title`.
- [ ] **Step 2: Run** `go test ./internal/reports -run 'Grid|NilLayout'` — expected: the new tests fail (no sections, no marker).
- [ ] **Step 3: Implement.** Wrapper attribute from a Go map `printBlockTitles`. Script, after the existing fit loop and before `splitItems()`: for each grid block in document order that has a title, is not `items` and still overflows: clone its `[data-print-fit]` content (inline font size removed) into a new continuation section; set `data-overflow`; append the marker; then trim the block's content until `scrollHeight <= clientHeight`: drop trailing child elements while more than one remains, then cut the last text node back word by word (binary search on its length), removing nodes left empty. `splitItems()` puts the Stavke table into its own section at the position sheet order gives it. Sections are ordered by the blocks' order in the grid markup. CSS for `.work-order-print-more`, `.work-order-print-continuation-section`, `.work-order-print-continuation-heading` (the first inside the `print-grid` markers, mirrored in `main.css`).
- [ ] **Step 4: Run** `go test ./internal/reports` and `npx vitest run src/lib/print-grid-css.test.ts` (from `apps/web`) — expected: PASS.
- [ ] **Step 5: Commit** "Continue overflowing print blocks on the next page".

### Task 2: The web sheet marks what does not fit

**Files:**
- Modify: `apps/web/src/components/WorkOrders/WorkOrderPrintSheet.tsx` (grid branch: marker element per titled block, `data-overflow` set by the fit pass)
- Modify: `apps/web/src/assets/main.css` + the same lines in `work_order_pdf.go` (overlay variant of the marker, inside the markers)
- Modify: `apps/web/src/i18n/locales/sr.ts`, `en.ts` (`workOrders.print.continued`; `settings.printLayout.warnings.overflow` now says the rest prints on the next page)
- Test: `apps/web/src/components/WorkOrders/WorkOrderPrintSheetGrid.test.tsx`

**Interfaces:**
- Consumes: class `work-order-print-more`, attribute `data-overflow` from Task 1.
- Produces: in every titled, non-Stavke block of the web grid sheet a hidden `<div class="work-order-print-more work-order-print-more-overlay" aria-hidden>`; shown by CSS only while the block has `data-overflow`.

- [ ] **Step 1: Write the failing tests:** the grid sheet renders one marker in `description` and none in `issueDate` or `items`; with `scrollHeight` stubbed above `clientHeight` for the description block the fit pass sets `data-overflow` on it and on no other block, and removes it again when the stub is lifted and the sheet re-renders.
- [ ] **Step 2: Run** `npx vitest run src/components/WorkOrders/WorkOrderPrintSheetGrid.test.tsx` — expected: FAIL.
- [ ] **Step 3: Implement** (`fitSheet` toggles the attribute after fitting each block; the overlay is absolutely positioned at the block's bottom edge on a white background).
- [ ] **Step 4: Run** `npx vitest run src/components/WorkOrders src/lib/print-grid-css.test.ts src/pages/PrintLayoutPage.test.tsx` and `go test ./internal/reports` — expected: PASS.
- [ ] **Step 5: Commit** "Mark overflowing blocks on the web print sheet".

### Task 3: Records and the whole check

**Files:** `apps/web/src/i18n/locales/sr.ts` + `en.ts` (the `printLayout` What's new entry gains a sentence), `apps/web/src/components/docs/chapters.tsx` (the "Izgled naloga" term), `docs/DECISIONS.md` (D-031: step 3 done), root `CLAUDE.md` (drop "continuation pages still to come", one sentence on the rule), `apps/web/CLAUDE.md`, changeset (minor).

- [ ] **Step 1:** Write the records.
- [ ] **Step 2: Run** `go test ./...` (from `iris-api/`) and `npm run lint && npm test && npm run build` (from `apps/web/`) — expected: all pass.
- [ ] **Step 3:** In Chromium against a seeded API: save a layout with a small Dorada, open an order with a long Dorada, fetch the PDF: page 1 shows the marker, page 2 the full text.
- [ ] **Step 4: Commit** "Record print layout continuation pages".

## Deviations from the spec (my calls)

- Row blocks (Način isporuke, Vrsta dokumenta, Paketi) are **repeated in full** on the continuation page instead of continuing with only the rows that did not fit: a checklist split over two pages is harder to read than one whole list, and one rule covers every block. Stavke still move (a long list must not print twice).
- The web sheet has the marker but no continuation page. It prints only when someone uses the browser's own print on the order page; the button, the preview and the PDF all come from the API template.
