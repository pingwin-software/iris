# Print layout editor (step 2 of 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An admin arranges the printed work order in Settings -> "Izgled naloga": drags and resizes blocks on the real sheet, switches optional blocks off and on, sees warnings, undoes, saves; the saved layout is what the PDF and the order page print.

**Architecture:** The editor is a page (`/settings/print-layout`, admins) that renders the real `WorkOrderPrintSheet` on screen with a sample order and the draft layout, under a transparent overlay of handles laid out on the same 12 x 24 CSS grid. All layout changes go through a pure engine (`lib/print-layout-editor.ts`) that can only return valid layouts or `null`; history is a pure reducer. The sheet's CSS leaves `@media print` so it can be shown on screen; only the page-level rules stay print-only. No API change: step 1 already stores and validates the layout.

**Tech Stack:** React 19, TypeScript, Vitest (jsdom), pointer events, existing shadcn primitives; Go only for one carried-over validation fix.

**Spec:** `docs/superpowers/specs/2026-12-28-print-layout-editor-design.md` (section "The editor"). Step 1: `docs/superpowers/plans/2026-12-28-print-layout-foundation.md`. Step 3 (continuation-page overflow) is a later plan.

## Global Constraints

- Grid 12 x 24, block ids, required blocks and minimum sizes come from `lib/print-layout.ts` (`PRINT_LAYOUT_SPECS`); the editor never hard-codes them.
- The engine never returns a layout `validatePrintLayout` refuses (property checked in its tests).
- Only admins reach the editor; operators get no route and no card.
- Desktop only: under 1024 px the page shows a read-only note, no handles.
- UI text in Serbian (`sr.ts`) and English (`en.ts`); code, comments and tests in English.
- No new dependency.
- With no saved layout nothing changes for the organization until "Sačuvaj".

## Review Focus

1. A full sheet (the default layout covers every cell): moving or swapping blocks must still be possible, never "always refused".
2. A drop with no valid result -> the layout stays as it was, nothing half-applied, the user sees why.
3. An organization whose `pdfSections` has sections off and no layout -> the editor opens with those blocks in the tray, not on the sheet.
4. Save failure (network, 422) -> draft kept, error shown, organization context unchanged.
5. Leaving with unsaved changes (route change, tab close) -> asked first.

---

### Task 1: Carried-over fixes from the step 1 review

**Files:** `iris-api/internal/printlayout/printlayout.go`, `iris-api/testdata/print_layout_cases.json`, `apps/web/src/lib/fixture-api.ts`, `apps/web/src/lib/print-layout.test.ts`, `iris-api/internal/reports/work_order_pdf.go`, `apps/web/src/assets/main.css`, `apps/web/src/components/WorkOrders/WorkOrderPrintSheet.tsx`.

- [ ] Shared invalid case `huge x wraps around`: block `items` with `x: 9223372036854775804, w: 4` (other blocks default) -> message `Blok izlazi van lista.`. Fails in Go only. Fix: compare `b.X > Columns-b.W` and `b.Y > Rows-b.H` (no sums). The TS test skips nothing: JSON numbers that large lose precision but stay far outside the grid.
- [ ] Fixture test: `updateSettings({ firmName: 'X', printLayout: <overlapping> })` rejects and `getSettings().firmName` is unchanged. Fix: validate the layout before any field is applied.
- [ ] Built-in check box: `width`/`height` `1.08em` (keeps 6 mm at the 15 px ceiling); both CSS copies.
- [ ] Fit order on the built-in sheet: checklist first, then Dorada (Go script and React effect).
- [ ] Run `go test ./internal/printlayout ./internal/reports`, `npx vitest run src/lib src/components/WorkOrders`. Commit `Tighten print layout validation and the built-in checklist`.

### Task 2: The sheet can be shown on screen

**Files:** `apps/web/src/assets/main.css`, `apps/web/src/components/WorkOrders/WorkOrderPrintSheet.tsx`, `apps/web/src/lib/print-grid-css.test.ts`, `apps/web/src/components/WorkOrders/WorkOrderPrintSheetGrid.test.tsx`.

**Produces:** `WorkOrderPrintSheet` prop `screen?: boolean` (adds class `work-order-print-sheet-screen`; default false). CSS: every `.work-order-print-*` rule outside `@media print`; `.work-order-print-sheet { display: none }` on screen, `.work-order-print-sheet-screen { display: flex }`, and inside `@media print` only `@page`, the `html/body/#root`, `body`, `body *`, `.work-order-screen-root` rules and `.work-order-print-sheet { display: flex !important }`.

- [ ] Test (in `print-grid-css.test.ts`): the `/* print-grid:start */` marker in `main.css` sits at brace depth 0; `.work-order-print-sheet-screen` rule exists. Test (grid test): `screen` adds the class. Watch them fail.
- [ ] Move the rules, add the prop. The rule bodies do not change.
- [ ] Tests green; `npm run build`. Commit `Let the print sheet render on screen`.

### Task 3: Layout engine and history

**Files:** Create `apps/web/src/lib/print-layout-editor.ts`, `apps/web/src/lib/print-layout-editor.test.ts`.

**Produces:**
- `interface GridRect { x: number; y: number; w: number; h: number }`
- `moveBlock(layout: PrintLayout, id: PrintLayoutBlockId, x: number, y: number): PrintLayout | null` — target clamped into the sheet.
- `resizeBlock(layout: PrintLayout, id: PrintLayoutBlockId, rect: GridRect): PrintLayout | null` — rect clamped to the sheet and the block's minimum.
- `removeBlock(layout, id): PrintLayout | null` (`null` for a required block), `addBlock(layout, id): PrintLayout | null` (default position and size if free, else the largest size down to the minimum at the first free spot in reading order), `offBlocks(layout): PrintLayoutBlockId[]` (sheet order).
- `editorStartLayout(stored: PrintLayout | null, sections: PDFSections): PrintLayout` — stored (normalized), else the default without the blocks whose section flag is off (`delivery`, `billing`, `shippingAddress`, `signatures` -> `signature`).
- `sameLayout(a, b): boolean` (after normalizing).
- History: `interface LayoutHistory { past: PrintLayout[]; present: PrintLayout; future: PrintLayout[] }`, `startHistory(layout)`, `commitLayout(history, layout)` (no entry when `sameLayout`; `past` capped at 100; clears `future`), `undoLayout(history)`, `redoLayout(history)`.

**Displacement rule** (blocks the moved or resized block now overlaps), per displaced block in reading order, first that works:
- on **move**: (1) relocate at its size to the free spot nearest its old position (Manhattan distance, ties: higher, then more left); (2) trim; (3) relocate at the largest smaller size down to its minimum;
- on **resize**: (1) trim; (2) relocate at its size; (3) relocate smaller.
- **Trim** removes the overlapped strip from the side of the displaced block the overlap touches (top, bottom, left or right), keeping it at or above its minimum; of the possible cuts the one leaving the largest area.
- Free cells are those not taken by the moved block's new rectangle, by untouched blocks, or by displaced blocks already settled. If any displaced block cannot be settled the result is `null`.

- [ ] Tests first, with the default layout as the full-sheet fixture: swapping `note` and `shippingAddress` by dragging `note` to x=5 (address lands at x=0, same size); dragging `finishing` to y=5 puts `parcels` under it (y=9, 3x5); growing `finishing` down by 2 rows trims `delivery` to y=16 h=6; growing `finishing` down until `delivery` would drop below 5 rows -> `null`; resize below the minimum clamps to the minimum; move past the edge clamps; `removeBlock('items')` -> `null`, `removeBlock('signature')` then `addBlock('signature')` restores the default; `addBlock` on a sheet with only a 2x2 hole -> `null` for `items`, block at the hole for `finishing`; `editorStartLayout(null, { ...DEFAULT, signatures: false })` has no `signature`; history: commit/undo/redo, equal commit adds nothing, undo at the start is a no-op. Property test: 300 random moves and resizes from the default (seeded PRNG) all return `null` or a layout with `validatePrintLayout(...) === null`, and at least a third succeed.
- [ ] Implement. Commit `Add the print layout editing engine`.

### Task 4: Sample orders

**Files:** Create `apps/web/src/lib/print-layout-samples.ts`, `apps/web/src/lib/print-layout-samples.test.ts`.

**Produces:** `type SampleKind = 'typical' | 'longest' | 'blank'`; `builtInSampleOrder(): WorkOrder` (a filled, generic job-shop order: 3 line items, note, Dorada, address, 2 parcels); `blankSampleOrder(): WorkOrder` (empty strings / nulls, order number empty); `pickSampleOrder(kind: SampleKind, orders: WorkOrder[]): WorkOrder` — `typical`: the most recent non-cancelled order (first in the list as returned), `longest`: most line items, ties by longest `jobDescription`, `blank`: the blank order; with no orders `typical` and `longest` fall back to the built-in sample.

- [ ] Tests, implement, commit `Add sample orders for the layout editor`.

### Task 5: The editor page

**Files:** Create `apps/web/src/pages/PrintLayoutPage.tsx`, `apps/web/src/components/print-layout/PrintLayoutCanvas.tsx` (scaled sheet + overlay + pointer and keyboard handling), `apps/web/src/components/print-layout/print-layout-pointer.ts` (pure pointer math) + test, `apps/web/src/components/settings/PrintLayoutSettings.tsx` (Settings card with "Uredi raspored"), `apps/web/src/pages/PrintLayoutPage.test.tsx`. Modify `App.tsx` (admin route `/settings/print-layout`, lazy), `pages/SettingsPage.tsx` (card replaces `PdfSectionsSettings`), `SettingsPage.modules.test.tsx`, `i18n/locales/sr.ts` + `en.ts` (`settings.printLayout.*`; remove `settings.pdf.*`), delete `components/settings/PdfSectionsSettings.tsx`, `components/platform/impersonation-actions.ts` only if `PUT /settings` has no label yet.

**Behavior:**
- Layout: header (title, state line "Koristi se ugrađeni izgled" / "Koristi se vaš raspored", buttons Poništi, Ponovi, Vrati na podrazumevano, Sačuvaj), left rail (switched-off blocks with "+", sample choice, warnings), sheet in the middle scaled to the free width (max 1).
- Overlay: one handle per block on the same grid as the sheet (`printBlockStyle`), showing the block's name on hover/selection, "x" for optional blocks, eight resize grips on the selected block. Drag moves, grips resize; the candidate from the engine is shown live; an impossible target shows a red outline and keeps the last valid layout; release commits one history entry.
- Pointer math (pure): `cellDelta(pixels: number, cellSize: number): number` rounds to the nearest cell; `resizedRect(start: GridRect, grip: Grip, dx: number, dy: number): GridRect` with `Grip = 'n'|'s'|'e'|'w'|'ne'|'nw'|'se'|'sw'`.
- Keyboard on a focused handle: arrows move by one cell, Shift+arrows resize from the bottom/right edge, Delete or Backspace switches an optional block off; Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z or Ctrl+Y redo (page level).
- Samples: radio typical / longest / blank; orders from `window.api.getWorkOrders({ limit: 50, view: 'summary' })`, failure -> built-in sample.
- Warnings: after each render every block is measured: fitted font below its ceiling -> "tekst je smanjen da stane"; still overflowing -> "ne staje ceo sadržaj: povećajte blok" (step 3 will turn this into the continuation note). A block switched off whose data the sample order has (e.g. packages with `parcels` off) -> "ovaj podatak se neće štampati". Warnings never block saving.
- Save: `updateSettings({ printLayout })`, then `setPrintLayout(saved.printLayout)` and `setPdfSections(saved.pdfSections)`, toast; on failure toast with the server message, draft kept. Enabled only when the draft differs from the start layout.
- Reset: `AlertDialog` confirmation, `updateSettings({ printLayout: null })`, context updated, draft back to `editorStartLayout(null, sections)`. Disabled when nothing is stored and the draft is untouched.
- Leave guard: `useUnsavedChangesGuard(dirty)` + `UnsavedChangesDialog`.
- Under 1024 px: note "Raspored se uređuje na računaru" and the sheet without handles.

- [ ] Tests first (`PrintLayoutPage.test.tsx`, jsdom, fixture API, organization context provided by a small wrapper): handles for every block of the start layout; "x" on Potpis moves it to the tray and "+" brings it back; no "x" on Klijent; ArrowDown on a focused handle that cannot move leaves the layout and announces it; a keyboard move on a sheet with a hole changes the handle's grid placement; undo restores; Save sends the normalized draft and updates the context, a rejected save keeps the draft; reset asks first and sends `null`; narrow screen shows the note and no handles. Pointer math unit tests.
- [ ] Implement, lint, `tsc`. Commit `Add the print layout editor`.

### Task 6: Records and a real-browser pass

**Files:** `apps/web/src/lib/whats-new.ts` + both locales + `components/whats-new/WhatsNewArt.tsx` (entry `printLayout`, `for: 'admins'`), `components/docs/chapters.tsx` (Settings chapter: replace the "Sadržaj radnog naloga (PDF)" term), landing page feature text if it lists Settings features, `docs/DECISIONS.md` (D-031 status: step 2 done), root `CLAUDE.md` + `apps/web/CLAUDE.md` (editor location, engine, CSS now outside `@media print`), changeset (minor).

- [ ] Write them. `node scripts/changeset.mjs add minor "Admins can arrange the printed work order themselves: Settings -> Izgled naloga, drag and resize the blocks on the sheet."`
- [ ] Drive it in Chromium against a seeded API: open the editor, drag a block, resize one, switch one off, save; fetch `/work-orders/{id}/report` and the order page print sheet and compare with the editor; undo/redo; reset. Screenshot for the user.
- [ ] Full checks: `go test ./...`; `npm run lint && npm test && npm run build`. Commit `Record the print layout editor` and push.

## Deviations from the spec (my calls)

- Switching a block off or on is by its "x" and the tray's "+", not also by dragging to and from the tray: one obvious way is easier to explain and the drop target adds failure cases for no new capability.
- "Blocks in the way are pushed down" is replaced by the displacement rule above (swap into the freed space, or trim the neighbor): the default layout covers the whole sheet, so pure pushing would refuse every move.
- The "longest order" sample is chosen from the 50 most recent orders in the browser, with no new endpoint.
