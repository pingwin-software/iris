# Work-order print layout editor — design

Status: draft for approval (2026-12-28). Proposed decision number: D-031.

## Intent

The printed work order ("radni nalog") has one fixed arrangement. Every shop
has its own habits on paper, so each "move Dorada under the packages" request
currently becomes a code change. Admins of an organization should arrange the
printout themselves: drag the sections of the sheet around as rectangles,
resize them, switch optional ones off, see the result at once and save.

It has to be very hard to produce a broken printout. The people using it are
shop admins, not designers.

## Goals

- An admin arranges the A4 work-order sheet visually by dragging and resizing
  blocks that snap to a grid.
- The arrangement is stored once per organization and used by every printout
  of that organization: the PDF from the API, the live preview while editing
  an order, and the browser print sheet on the order page.
- Overflow has defined behavior for every block. Nothing is cut off silently.
- The editor shows the sheet filled with a real order, including a "longest
  order" stress case, before anything is saved.
- An organization that never opens the editor prints exactly as it does today.

## Non-goals

- Free positioning in millimetres, overlapping blocks, rotation.
- Custom blocks (free text, images, a logo), renaming block titles, per-block
  fonts, colors or borders.
- More than one layout per organization (per user, per customer, per document
  type), landscape or other paper sizes.
- Arranging the continuation page.
- Editing layouts from the Backoffice.
- A phone-sized editor.

## Anti-goals

- A layout that can be saved but prints with overlapping, clipped or missing
  required content.
- The preview and the PDF disagreeing.
- Any change to the printout of an organization that did not touch the editor.

## How it works today (constraints)

- The sheet is drawn twice: a Go HTML template rendered to PDF with chromedp
  (`iris-api/internal/reports/work_order_pdf.go`, CSS inline) and a React
  component (`apps/web/src/components/WorkOrders/WorkOrderPrintSheet.tsx`,
  CSS in `apps/web/src/assets/main.css`). They are maintained as twins. The
  order form's live preview shows the Go HTML in an iframe.
- Visibility of five optional sections is `OrganizationSettings.pdfSections`
  (`delivery`, `billing`, `shippingAddress`, `completion`, `signatures`),
  stored in `app_settings`, edited in Settings ("PdfSectionsSettings"). Only
  the two print renderers read them; the order form does not hide anything
  based on them. `completion` is stored and editable but gates nothing today
  ("Rok završetka posla" always prints).
- Overflow today: description, items and finishing shrink their font to a 9 px
  floor; items that still do not fit move to a continuation page.
- Settings need no migration (key/value `app_settings`), but the shape is a
  contract-sync point (openapi, Go domain types, `apps/web/src/types/settings.ts`,
  fixtures).

## Approaches

1. **Snap grid (chosen).** The sheet body is a fixed grid; blocks occupy whole
   cells, cannot overlap or leave the sheet, and push each other out of the
   way. Chosen by the user: it is the only option where an ugly or invalid
   sheet is hard to make.
2. **Free canvas.** Any block anywhere, to the millimetre. More freedom, but
   overlaps and gaps are easy, and overflow rules become per-case. Rejected as
   not foolproof.
3. **Ordered rows.** Blocks in rows, reorder by drag, split a row into columns.
   Simplest, but cannot express a tall side column next to several stacked
   blocks, which is exactly today's sheet (the delivery column). Rejected.

## Design

### Blocks

The title strip ("RADNI NALOG" + order number) stays fixed at the top and is
not a block. Below it, the body is a grid of **12 columns x 24 rows** of equal
size filling the rest of the printable page.

| Block id | Content | Can be switched off |
| --- | --- | --- |
| `client` | Client name, address, PIB/MB | no |
| `issueDate` | Datum izdavanja | no |
| `completionDate` | Rok završetka posla | yes |
| `description` | Opis posla | no |
| `items` | Stavke table, contact person, total | no |
| `billing` | Faktura / otpremnica / ... marks | yes (`billing`) |
| `finishing` | Dorada | yes |
| `parcels` | Paketi | yes |
| `delivery` | Delivery checklist | yes (`delivery`) |
| `note` | Napomena | no |
| `shippingAddress` | Adresa za dostavu | yes (`shippingAddress`) |
| `signature` | Izdao / izvršilac | yes (`signatures`) |

Each block type has a static minimum width and height in cells (builder's
call per block).

### Stored shape

`OrganizationSettings.printLayout`, nullable, `app_settings` key
`print_layout`:

```json
{ "version": 1,
  "blocks": [ { "id": "client", "x": 0, "y": 0, "w": 9, "h": 3 } ] }
```

- A block absent from `blocks` is switched off.
- `null` means "never customized": the current fixed template renders,
  untouched. (My call: keeping the legacy path is what guarantees the
  "nothing changes until you touch it" goal. It can be retired later.)
- `pdfSections` stays in the contract because the legacy template reads it.
  The editor replaces the old "PDF sections" settings card and becomes the
  only place to switch a section on or off. Rules (my calls):
  - The editor opens, for a `null` organization, with the default layout
    minus the blocks whose flag is currently off (`delivery`, `billing`,
    `shippingAddress`, `signatures`). `finishing`, `parcels` and
    `completionDate` start on. If nothing is changed, there is nothing to
    save and the organization stays on `null`.
  - Saving a layout also writes those four flags, derived from which blocks
    are present, in the same write. `completion` is left as stored; it has
    no effect on either path and is not exposed any more.
  - "Vrati na podrazumevano" stores `null` and keeps the flags as last
    derived, so the legacy template comes back with the same sections on.
  - Switching a single section off therefore means saving a grid layout. The
    legacy sheet sizes some boxes by content (the description grows, Dorada
    and Paketi appear conditionally), the grid has fixed boxes, so the sheet
    looks slightly different after the first save. The editor shows exactly
    that sheet before saving.
- Switched-off blocks do not hide fields in the order form (my call, out of
  scope for now): the data stays visible in the app. When a block that has a
  form field is switched off (`finishing`, `shippingAddress`, `parcels`), the
  editor says so once ("Dorada se više neće štampati; polje ostaje u nalogu").
- Validation lives on the server with a TypeScript twin used by the editor:
  known ids, no duplicates, inside the 12 x 24 grid, no overlap, the static
  minimum size per block type respected, every required block present. An invalid layout is rejected with
  400 and never stored.

### Rendering

With a layout, both renderers place blocks with CSS grid
(`grid-column: x+1 / span w`, `grid-row: y+1 / span h`) inside a fixed-height
body, each block drawn as a bordered box with its label. Block content markup
is reused from today's template. The Go template and the React sheet stay
twins, and a browser test (Playwright, skipped where no browser is installed)
renders the same layout and order through both and compares block rectangles.

A built-in **default layout** reproduces today's arrangement on the grid. It
is what the editor opens with for an organization with `null`, and what
"Vrati na podrazumevano" restores (restoring saves `null` again, so the legacy
template returns).

### Overflow

Blocks have a fixed size, so each type has a rule:

- **Text blocks** (`description`, `finishing`, `note`, `shippingAddress`,
  `client`): shrink the font down to the 9 px floor. If the text still does
  not fit, the block shows what fits plus "nastavak na sledećoj strani →",
  and the full text is printed on the continuation page under the block's
  heading.
- **`items`**: as today: shrink, then move trailing rows to the continuation
  page with the "još N stavki" note.
- **Row blocks** (`delivery`, `billing`, `parcels`): rows compress down to a
  floor; rows that still do not fit continue on the continuation page under
  the block's heading, with the same "nastavak" marker. This also covers
  values added after the layout was saved (a new delivery method) and orders
  with many packages. The editor additionally warns when the organization's
  current values need more room than the block has; that check is guidance
  in the editor only, the server validates static minimums.
- **Single-value blocks** (dates, signature): shrink the font.

The continuation page keeps its current fixed look and lists whatever
overflowed, in sheet order.

### The editor

Settings -> "Izgled naloga" (admins only; the API already restricts settings
writes to admins). Desktop only: below roughly 1024 px it shows the current
sheet read-only with a note to open it on a computer.

```
+ Blokovi --------+  +------------- A4 --------------+  Pregled sa:
| Potpis      [+] |  | KLIJENT              | DATUM  |  (o) tipičan nalog
| Naplata     [+] |  | OPIS POSLA                    |  ( ) najduži nalog
| (switched off)  |  | STAVKE            | PAKETI    |  ( ) prazan nalog
+-----------------+  |                   | DORADA    |
                     | NAPOMENA | ADRESA | ISPORUKA  |  ! Dorada: tekst ne
[Poništi] [Vrati na podrazumevano]       [Sačuvaj]      staje, ide na 2. stranu
```

- The sheet is the real React print sheet, scaled, filled with a sample
  order, with drag and resize handles on top. What is on screen is what
  prints.
- **Move:** drag a block; it snaps to cells. Blocks in the way are pushed
  down; if there is no room, the drop is refused and the block returns.
- **Resize:** drag an edge or corner, never below the block's minimum.
- **Switch off / on:** drag to the tray or use the block's "x"; bring back by
  dragging from the tray or "+" (placed in the first free spot that fits).
  Required blocks have no "x".
- **Samples:** "tipičan" and "najduži" are the organization's own orders
  (longest = most line items, then longest description, among recent orders);
  "prazan" shows the sheet as printed for filling in by pen. With no orders
  yet, built-in sample data is used.
- **Warnings:** a side list names every block whose content does not fit with
  the chosen sample and says what will happen (shrunk, or continues on page
  2). Warnings never block saving; invalid layouts cannot be produced at all.
- **Safety:** undo/redo (Ctrl+Z / Ctrl+Shift+Z), "Vrati na podrazumevano"
  with confirmation, a leave-page guard for unsaved changes, keyboard moves
  (arrows move the selected block, Shift+arrows resize).
- After saving, the order form preview, the PDF and the order page print
  sheet all use the new layout.

### Rules that matter

- One layout per organization; only admins change it.
- Required blocks can be moved and resized, never removed.
- The server is the authority on validity; the editor only prevents mistakes
  earlier.
- Fixture mode supports the setting and the editor like any other setting.

## Left to the builder

- Exact minimum sizes per block and the default layout's coordinates.
- The drag implementation. My call: a small pure layout engine of our own
  (move, resize, push, first-free-spot; unit tested) driven by pointer events,
  rather than a new dependency; the grid is small and the rules are specific.
- How the samples reach the editor (a settings preview endpoint that picks
  the orders, or the existing order list).
- Border treatment so adjacent blocks share one line.
- Splitting the work into PRs. Suggested: (1) shape, validation, grid
  rendering in both renderers behind `printLayout`; (2) the editor;
  (3) overflow continuation for text blocks, if not already in (1).

## Also part of the work (repo rules)

Contract sync (openapi, Go types, TS types, fixtures), a `D-031` entry in
`docs/DECISIONS.md`, a changeset, a "Šta je novo" entry for admins, the
Dokumentacija chapter for Settings/print, a label for the mutating route in
the impersonation action list if a new route is added, and a mention on the
landing page.
