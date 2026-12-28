# Print layout foundation (step 1 of 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An organization can have a stored print layout (blocks on a 12 x 24 grid) and both work-order renderers draw the sheet from it; with no layout stored, nothing changes.

**Architecture:** A pure layout module exists twice as twins (Go `internal/printlayout`, TS `lib/print-layout.ts`) and is pinned by one shared JSON file of cases both test suites read. The layout travels in `OrganizationSettings.printLayout` (`app_settings` key `print_layout`). Each renderer keeps its current markup for `null` and gains a grid branch that places one bordered box per block with CSS grid; the grid CSS is one marked section kept byte-identical in the Go template and `main.css`.

**Tech Stack:** Go (html/template, chromedp tests already in `internal/reports`), React 19 + TypeScript, Vitest, Tailwind v4 / plain CSS.

**Spec:** `docs/superpowers/specs/2026-12-28-print-layout-editor-design.md`

Steps 2 (the editor, replacing the "PDF sections" card) and 3 (continuation-page overflow for text and row blocks) get their own plans. Until step 2 ships there is no UI that saves a layout.

## Global Constraints

- Grid: 12 columns x 24 rows; `version` is `1`.
- Block ids: `client`, `issueDate`, `completionDate`, `description`, `items`, `billing`, `finishing`, `parcels`, `delivery`, `note`, `shippingAddress`, `signature`.
- Required (cannot be absent): `client`, `issueDate`, `description`, `items`, `note`.
- `printLayout: null` renders the current template untouched (no diff in existing report tests' output).
- Saving a layout derives `pdfSections.delivery|billing|shippingAddress|signatures` from the presence of blocks `delivery|billing|shippingAddress|signature`; `pdfSections.completion` is never touched. Saving `null` keeps the flags as they are.
- Font floor for shrinking is 9 px (existing `MIN`).
- Code, comments, tests in English; API validation messages in Serbian (`sr-Latn`).
- Contract sync: openapi, Go domain types, `apps/web/src/types/settings.ts`, fixtures (Go fixture store, `lib/fixture-api.ts`).
- No new dependency.

## Review Focus

1. Stored `print_layout` that no longer validates (hand-edited, older shape) -> read as `null`, the sheet still prints with the legacy template.
2. `PUT /settings` without a `printLayout` key -> layout unchanged; with `"printLayout": null` -> layout cleared. The two must not be confused.
3. A layout with holes (cells no block covers) -> prints with empty space there, no stray borders, no shifted blocks.
4. An order with nothing for an optional block (no parcels, empty Dorada, no shipping address) -> the box prints empty with its label, the grid does not collapse.
5. Text longer than its block at the 9 px floor -> clipped inside its own box (step 3 adds the continuation); it must never spill over a neighbor.

---

### Task 1: Layout rules in Go (`internal/printlayout`) and the shared cases

**Files:**
- Create: `iris-api/internal/printlayout/printlayout.go`, `iris-api/internal/printlayout/printlayout_test.go`
- Create: `iris-api/testdata/print_layout_cases.json`
- Modify: `iris-api/internal/domain/types.go` (types only)

**Interfaces — Produces:**
- `domain.PrintLayout{ Version int; Blocks []PrintLayoutBlock }` (`json:"version"`, `json:"blocks"`), `domain.PrintLayoutBlock{ ID string; X, Y, W, H int }` (`json:"id","x","y","w","h"`).
- `printlayout.Columns = 12`, `printlayout.Rows = 24`, `printlayout.Version = 1`.
- `printlayout.Spec{ ID string; Required bool; MinW, MinH int }`, `printlayout.Specs() []Spec` (sheet order as in Global Constraints).
- `printlayout.Default() domain.PrintLayout`
- `printlayout.Validate(layout domain.PrintLayout) error` — error text is the Serbian message.
- `printlayout.Normalize(layout domain.PrintLayout) domain.PrintLayout` — blocks sorted by `y`, then `x`; `Version` set to 1.
- `printlayout.Has(layout domain.PrintLayout, id string) bool`

Minimum sizes (w x h): client 4x2, issueDate 2x1, completionDate 2x1, description 4x2, items 6x4, billing 3x2, finishing 2x2, parcels 2x2, delivery 3x4, note 3x2, shippingAddress 3x2, signature 3x1.

Default layout (`id x y w h`): client 0 0 9 2 · issueDate 9 0 3 1 · completionDate 9 1 3 1 · description 0 2 12 3 · items 0 5 9 10 · parcels 9 5 3 5 · finishing 9 10 3 4 · delivery 9 14 3 8 · billing 0 15 9 3 · note 0 18 4 4 · shippingAddress 4 18 5 4 · signature 0 22 12 2.

Messages: unknown id `Raspored naloga sadrži nepoznat blok.`; duplicate `Blok se u rasporedu naloga pojavljuje dva puta.`; out of grid `Blok izlazi van lista.`; overlap `Blokovi u rasporedu naloga se preklapaju.`; below minimum `Blok je manji od najmanje dozvoljene veličine.`; required missing `U rasporedu naloga nedostaje obavezan blok.`; wrong version `Nepoznata verzija rasporeda naloga.`

`print_layout_cases.json`: `{ "default": <layout>, "valid": [{name, layout}], "invalid": [{name, layout, message}] }` with at least: default; default without every optional block; a layout with a hole; one invalid case per message above; a block with `w: 0`; negative `x`; `y + h = 25`.

- [ ] **Step 1:** Write `printlayout_test.go`: `TestDefaultIsValid`, `TestDefaultMatchesSharedCases` (deep-equal with the JSON `default`), `TestSharedCases` (every `valid` passes; every `invalid` fails with exactly `message`), `TestDefaultCoversEveryCell` (12*24 cells each covered once), `TestNormalizeOrdersBlocks`.
- [ ] **Step 2:** `go test ./internal/printlayout` — FAIL (package missing).
- [ ] **Step 3:** Add the domain types, write the JSON cases, implement the package. Overlap check with a 12x24 occupancy array.
- [ ] **Step 4:** `go test ./internal/printlayout` — PASS.
- [ ] **Step 5:** Commit `Add print layout rules and shared cases`.

### Task 2: Store and contract (`OrganizationSettings.printLayout`)

**Files:**
- Modify: `iris-api/internal/domain/types.go`, `iris-api/internal/store/settings_sqlite.go`, `iris-api/internal/store/settings_fixtures.go`, `iris-api/internal/store/fixtures.go` (fixture field), `iris-api/openapi.yaml`
- Create: `iris-api/internal/store/settings_print_layout_test.go`

**Interfaces — Consumes:** Task 1. **Produces:**
- `OrganizationSettings.PrintLayout *PrintLayout` (`json:"printLayout"`, always present, `null` when unset).
- `OrganizationSettingsUpdate.PrintLayout OptionalPrintLayout` (`json:"printLayout"`), `domain.OptionalPrintLayout{ Set bool; Value *PrintLayout }` with `UnmarshalJSON` (`null` -> `Set: true, Value: nil`; absent key -> zero value).
- Setting key `print_layout`; a cleared layout is stored as the JSON text `null`.
- openapi: schemas `PrintLayout`, `PrintLayoutBlock` (id enum, integer bounds), `printLayout` nullable on `OrganizationSettings` (required) and `OrganizationSettingsUpdate`.

- [ ] **Step 1:** Tests, run against both stores the way `settings_firm_name_test.go` does: `TestPrintLayoutDefaultsToNil`; `TestPrintLayoutRoundTrip` (saved default comes back normalized); `TestPrintLayoutRejectsInvalid` (overlap -> validation error, nothing stored); `TestPrintLayoutSaveDerivesSections` (layout without `delivery` and `signature` -> those flags false, `billing`/`shippingAddress` true, `completion` as before); `TestPrintLayoutClearKeepsSections` (`Set: true, Value: nil` -> `nil`, flags unchanged); `TestPrintLayoutUntouchedWhenAbsent` (firm-name-only update leaves it); `TestPrintLayoutStoredGarbageReadsAsNil` (SQL store: write `{"version":1,"blocks":[]}` directly -> `nil`); `TestOptionalPrintLayoutUnmarshal` (absent / null / object).
- [ ] **Step 2:** `go test ./internal/store -run PrintLayout` — FAIL.
- [ ] **Step 3:** Implement: load (unmarshal, `Validate`, else nil), update (validate -> 400 via `newValidationError`, `Normalize`, write layout and derived `pdf_sections` in the same transaction), fixture store twin, clone on read. Add the key to the `IN (...)` list.
- [ ] **Step 4:** openapi schemas and descriptions.
- [ ] **Step 5:** `go test ./internal/store ./internal/api` — PASS.
- [ ] **Step 6:** Commit `Store the print layout in organization settings`.

### Task 3: Grid branch in the Go template

**Files:**
- Modify: `iris-api/internal/reports/work_order_pdf.go`
- Create: `iris-api/internal/reports/work_order_grid_test.go`

**Interfaces — Consumes:** `settings.PrintLayout`. **Produces (markup both renderers share):**
- Body: `<div class="work-order-print-grid">`, one child per block: `<div class="work-order-print-block work-order-print-block-<id>" data-block="<id>" style="grid-column: <x+1> / span <w>; grid-row: <y+1> / span <h>">`.
- Content to shrink inside a block carries `data-print-fit`.
- Sheet gets class `work-order-print-sheet-grid`.
- CSS between the lines `/* print-grid:start */` and `/* print-grid:end */`.

Grid CSS decisions: `.work-order-print-grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); grid-template-rows: repeat(24, minmax(0, 1fr)); flex: 1 1 auto; min-height: 0; }`; a block is `overflow: hidden; min-width: 0; min-height: 0; border: 1px solid #000; margin: 0 -1px -1px 0;` so neighbors share a line. Inside a block the existing content classes are reused; block-specific overrides (no fixed mm widths/heights, no own outer borders) live in the marked section. Block content: `parcels` and `finishing` always draw their box (blank when the order has none); `shippingAddress` draws only the address; `items` keeps contact and total as its footer; `signature` as today.

Fit script: in grid mode run the shrink loop for every `.work-order-print-block` that has a `[data-print-fit]` child (block is the panel), then the existing `splitItems` with the `items` block as panel.

- [ ] **Step 1:** Tests: `TestGridLayoutPlacesBlocks` (default layout: every block id present once with the expected inline style, e.g. `data-block="items" style="grid-column: 1 / span 9; grid-row: 6 / span 10"`); `TestGridLayoutOmitsAbsentBlocks` (no `delivery` block -> no `data-block="delivery"`, checklist labels absent); `TestGridLayoutEmptyOptionalBlocks` (order without parcels/finishing/address still has those three boxes with labels `PAKETI`, `DORADA`, `ADRESA ZA DOSTAVU:`); `TestNilLayoutKeepsLegacyMarkup` (no `work-order-print-grid` in output, `work-order-print-body` present); `TestGridBlocksDoNotOverflowNeighbors` (chromedp, like the existing PDF tests: a 3000-character Dorada in a 2x2 block; evaluate `getBoundingClientRect` of every block and assert none exceeds its grid cell rect and the sheet stays one page).
- [ ] **Step 2:** `go test ./internal/reports -run Grid` — FAIL.
- [ ] **Step 3:** Implement: `printData.Grid []gridBlock{ ID, Style string }` built from the layout; `{{if .Grid}}` grid branch using `{{define "block-<id>"}}` templates; CSS section; script branch.
- [ ] **Step 4:** `go test ./internal/reports` — PASS, existing tests unchanged.
- [ ] **Step 5:** Render the default layout for a demo order to a PNG next to the legacy sheet and compare by eye; tune paddings in the marked CSS only.
- [ ] **Step 6:** Commit `Render the work order from a stored print layout`.

### Task 4: Layout rules in TypeScript and the settings shape

**Files:**
- Create: `apps/web/src/lib/print-layout.ts`, `apps/web/src/lib/print-layout.test.ts`
- Modify: `apps/web/src/types/settings.ts`, `apps/web/src/lib/fixture-api.ts`, `apps/web/src/contexts/OrganizationContext.ts`, `apps/web/src/App.tsx`, the settings update type used by `window.api.updateSettings`

**Interfaces — Produces:**
- `PrintLayoutBlockId` union, `PrintLayoutBlock { id; x; y; w; h }`, `PrintLayout { version: 1; blocks: PrintLayoutBlock[] }` in `types/settings.ts`; `OrganizationSettings.printLayout: PrintLayout | null`; update payload `printLayout?: PrintLayout | null`.
- `PRINT_LAYOUT_COLUMNS`, `PRINT_LAYOUT_ROWS`, `PRINT_LAYOUT_SPECS`, `defaultPrintLayout()`, `validatePrintLayout(layout): string | null` (same messages), `normalizePrintLayout(layout)`, `printLayoutHas(layout, id)`, `printBlockStyle(block): { gridColumn: string; gridRow: string }`, `derivePdfSections(layout, current): PDFSections`.
- `useOrganization().printLayout` and `setPrintLayout`.

- [ ] **Step 1:** `print-layout.test.ts` reads `iris-api/testdata/print_layout_cases.json` from disk (`node:fs`, path from `import.meta.url`): default equals `defaultPrintLayout()`; every valid/invalid case matches, messages included; `printBlockStyle({x:0,y:5,w:9,h:10})` is `{ gridColumn: "1 / span 9", gridRow: "6 / span 10" }`; `derivePdfSections` mirrors Task 2's rule. Fixture-api test: update with a layout stores it and derives flags; `printLayout: null` clears; invalid rejects with the message.
- [ ] **Step 2:** `npx vitest run src/lib/print-layout.test.ts` — FAIL.
- [ ] **Step 3:** Implement the module, the types, fixture mode, context wiring.
- [ ] **Step 4:** `npx tsc -b --noEmit && npx vitest run src/lib` — PASS.
- [ ] **Step 5:** Commit `Add the print layout twin and settings shape to the web app`.

### Task 5: Grid branch in the React print sheet

**Files:**
- Modify: `apps/web/src/components/WorkOrders/WorkOrderPrintSheet.tsx`, `apps/web/src/assets/main.css`
- Create: `apps/web/src/components/WorkOrders/WorkOrderPrintSheetGrid.test.tsx`, `apps/web/src/lib/print-grid-css.test.ts`

**Interfaces — Consumes:** Task 4, and Task 3's markup contract (same class names, `data-block`, `data-print-fit`, inline styles).

- [ ] **Step 1:** Tests: grid render with the default layout has one `[data-block]` per block with `style.gridColumn`/`gridRow` from `printBlockStyle`; a layout without `delivery` has no delivery checklist; `printLayout: null` renders `.work-order-print-body` and no `.work-order-print-grid`; empty optional blocks still render their label. `print-grid-css.test.ts`: the text between `/* print-grid:start */` and `/* print-grid:end */` in `main.css` equals the one in `iris-api/internal/reports/work_order_pdf.go` after trimming each line.
- [ ] **Step 2:** Run both — FAIL.
- [ ] **Step 3:** Implement: `printLayout` from `useOrganization()` (prop override for the future editor: `layout?: PrintLayout | null`); grid branch; a layout effect that runs `fitPanelFont` for every block with a `[data-print-fit]` child; copy the marked CSS section.
- [ ] **Step 4:** `npm run lint && npx vitest run && npm run build` — PASS.
- [ ] **Step 5:** In fixture or seeded mode, save the default layout through the API (curl `PUT /settings`), open an order, confirm the form preview, the PDF and the order-page print sheet show the grid sheet and match each other; screenshot.
- [ ] **Step 6:** Commit `Draw the print sheet from the stored layout in the web app`.

### Task 6: Records

**Files:** `docs/DECISIONS.md` (D-031), root `CLAUDE.md` (one pitfall bullet: layout shape, twins, the marked CSS section, the shared cases file, legacy path for `null`), `apps/web/CLAUDE.md` (one line), `.changeset/*.md`.

- [ ] **Step 1:** Write them. Changeset: `node scripts/changeset.mjs add minor "Organizations can store a layout for the printed work order (groundwork for the layout editor); printouts are unchanged until one is saved."`
- [ ] **Step 2:** Full checks: `go test ./...` in `iris-api/`; `npm run lint && npm test && npm run build` in `apps/web/`.
- [ ] **Step 3:** Commit `Record the print layout decision` and push.

## Deviations from the spec (my calls)

- The spec's "browser test comparing block rectangles in both renderers" is replaced by three cheaper pins that together give the same guarantee: the shared cases file, identical inline grid styles asserted on both sides, and the byte-identical marked CSS section. A cross-toolchain browser test would need a built web bundle inside the Go test run.
- No "Šta je novo" entry in this step: nothing changes for users until the editor ships.
