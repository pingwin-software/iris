/**
 * Rules for an organization's arrangement of the printed work order (D-031):
 * the sheet's grid, the known blocks with their minimum sizes, the default
 * arrangement and validation.
 *
 * TypeScript twin of `iris-api/internal/printlayout`. Both are pinned by
 * `iris-api/testdata/print_layout_cases.json`, so change the three together.
 */
import type {
  PDFSections,
  PrintLayout,
  PrintLayoutBlock,
  PrintLayoutBlockId,
} from '@/types/settings'

/** Size of the grid the sheet body is divided into. */
export const PRINT_LAYOUT_COLUMNS = 12
export const PRINT_LAYOUT_ROWS = 24
/** The only layout version understood so far. */
export const PRINT_LAYOUT_VERSION = 1

export interface PrintLayoutSpec {
  id: PrintLayoutBlockId
  /** Required blocks can be moved and resized but never switched off. */
  required: boolean
  /** Smallest size, in cells, at which the block's content is still usable. */
  minW: number
  minH: number
}

/** Every block type in sheet order. */
export const PRINT_LAYOUT_SPECS: readonly PrintLayoutSpec[] = [
  { id: 'client', required: true, minW: 4, minH: 2 },
  { id: 'issueDate', required: true, minW: 2, minH: 1 },
  { id: 'completionDate', required: false, minW: 2, minH: 1 },
  { id: 'description', required: true, minW: 4, minH: 2 },
  { id: 'items', required: true, minW: 6, minH: 4 },
  { id: 'billing', required: false, minW: 3, minH: 2 },
  { id: 'finishing', required: false, minW: 2, minH: 2 },
  { id: 'parcels', required: false, minW: 2, minH: 3 },
  { id: 'delivery', required: false, minW: 3, minH: 5 },
  { id: 'note', required: true, minW: 3, minH: 2 },
  { id: 'shippingAddress', required: false, minW: 3, minH: 2 },
  { id: 'signature', required: false, minW: 3, minH: 2 },
]

export function printLayoutSpec(id: string): PrintLayoutSpec | undefined {
  return PRINT_LAYOUT_SPECS.find((spec) => spec.id === id)
}

/** Today's sheet expressed on the grid: what the editor starts from. */
export function defaultPrintLayout(): PrintLayout {
  return {
    version: PRINT_LAYOUT_VERSION,
    blocks: [
      { id: 'client', x: 0, y: 0, w: 9, h: 2 },
      { id: 'issueDate', x: 9, y: 0, w: 3, h: 1 },
      { id: 'completionDate', x: 9, y: 1, w: 3, h: 1 },
      { id: 'description', x: 0, y: 2, w: 12, h: 3 },
      { id: 'items', x: 0, y: 5, w: 9, h: 10 },
      { id: 'parcels', x: 9, y: 5, w: 3, h: 5 },
      { id: 'finishing', x: 9, y: 10, w: 3, h: 4 },
      { id: 'delivery', x: 9, y: 14, w: 3, h: 8 },
      { id: 'billing', x: 0, y: 15, w: 9, h: 3 },
      { id: 'note', x: 0, y: 18, w: 4, h: 4 },
      { id: 'shippingAddress', x: 4, y: 18, w: 5, h: 4 },
      { id: 'signature', x: 0, y: 22, w: 12, h: 2 },
    ],
  }
}

// Shown to the admin as they are, hence Serbian; identical to the API's.
export const PRINT_LAYOUT_ERRORS = {
  version: 'Nepoznata verzija rasporeda naloga.',
  unknown: 'Raspored naloga sadrži nepoznat blok.',
  duplicate: 'Blok se u rasporedu naloga pojavljuje dva puta.',
  outside: 'Blok izlazi van lista.',
  tooSmall: 'Blok je manji od najmanje dozvoljene veličine.',
  overlap: 'Blokovi u rasporedu naloga se preklapaju.',
  required: 'U rasporedu naloga nedostaje obavezan blok.',
} as const

/**
 * Returns the message for the first rule the layout breaks, or null. The checks
 * run in the API's order: version, then per block known, unique, inside the
 * sheet, minimum size, overlap; then required blocks.
 */
export function validatePrintLayout(layout: PrintLayout): string | null {
  if (layout.version !== PRINT_LAYOUT_VERSION) return PRINT_LAYOUT_ERRORS.version
  const seen = new Set<string>()
  const taken = new Set<number>()
  for (const b of layout.blocks ?? []) {
    const spec = printLayoutSpec(b.id)
    if (!spec) return PRINT_LAYOUT_ERRORS.unknown
    if (seen.has(b.id)) return PRINT_LAYOUT_ERRORS.duplicate
    seen.add(b.id)
    const whole = [b.x, b.y, b.w, b.h].every(Number.isInteger)
    if (
      !whole ||
      b.x < 0 ||
      b.y < 0 ||
      b.w < 1 ||
      b.h < 1 ||
      b.x + b.w > PRINT_LAYOUT_COLUMNS ||
      b.y + b.h > PRINT_LAYOUT_ROWS
    ) {
      return PRINT_LAYOUT_ERRORS.outside
    }
    if (b.w < spec.minW || b.h < spec.minH) return PRINT_LAYOUT_ERRORS.tooSmall
    for (let y = b.y; y < b.y + b.h; y++) {
      for (let x = b.x; x < b.x + b.w; x++) {
        const cell = y * PRINT_LAYOUT_COLUMNS + x
        if (taken.has(cell)) return PRINT_LAYOUT_ERRORS.overlap
        taken.add(cell)
      }
    }
  }
  for (const spec of PRINT_LAYOUT_SPECS) {
    if (spec.required && !seen.has(spec.id)) return PRINT_LAYOUT_ERRORS.required
  }
  return null
}

/**
 * A copy with the current version and the blocks in reading order (top to
 * bottom, then left to right), so equal layouts compare and store equally.
 */
export function normalizePrintLayout(layout: PrintLayout): PrintLayout {
  const blocks = layout.blocks
    .map((block, index) => ({ block: { ...block }, index }))
    .sort((a, b) => a.block.y - b.block.y || a.block.x - b.block.x || a.index - b.index)
    .map((entry) => entry.block)
  return { version: PRINT_LAYOUT_VERSION, blocks }
}

/** Whether the block is on the sheet. */
export function printLayoutHas(layout: PrintLayout, id: PrintLayoutBlockId): boolean {
  return layout.blocks.some((block) => block.id === id)
}

/**
 * CSS grid placement of a block. The API's print template writes the same two
 * values into its inline style, which is what keeps the preview and the PDF
 * identical.
 */
export function printBlockStyle(block: PrintLayoutBlock): { gridColumn: string; gridRow: string } {
  return {
    gridColumn: `${block.x + 1} / span ${block.w}`,
    gridRow: `${block.y + 1} / span ${block.h}`,
  }
}

/**
 * Section flags as the API derives them when a layout is saved: the four that
 * have a block follow its presence; `completion` has none and is kept.
 */
export function derivePdfSections(layout: PrintLayout, current: PDFSections): PDFSections {
  return {
    ...current,
    delivery: printLayoutHas(layout, 'delivery'),
    billing: printLayoutHas(layout, 'billing'),
    shippingAddress: printLayoutHas(layout, 'shippingAddress'),
    signatures: printLayoutHas(layout, 'signature'),
  }
}
