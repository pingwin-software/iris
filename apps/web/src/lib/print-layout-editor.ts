/**
 * Editing an organization's print layout (D-031): every change the editor can
 * make goes through here, and every function returns a layout the rules accept
 * or `null` when the change is impossible. Nothing is mutated.
 *
 * The default layout covers the whole sheet, so a block can only move or grow
 * if what it lands on gives way. Displaced blocks are settled one by one:
 * moved into free space (which includes the space the moved block left),
 * trimmed on the side that was run over, or moved at a smaller size.
 */
import {
  PRINT_LAYOUT_COLUMNS,
  PRINT_LAYOUT_ROWS,
  PRINT_LAYOUT_SPECS,
  PRINT_LAYOUT_VERSION,
  defaultPrintLayout,
  normalizePrintLayout,
  printLayoutSpec,
  type PrintLayoutSpec,
} from '@/lib/print-layout'
import type {
  PDFSections,
  PrintLayout,
  PrintLayoutBlock,
  PrintLayoutBlockId,
} from '@/types/settings'

/** A rectangle of grid cells. */
export interface GridRect {
  x: number
  y: number
  w: number
  h: number
}

type Mode = 'move' | 'resize'

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(Math.round(value), min), max)
}

function overlaps(a: GridRect, b: GridRect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

function isFree(rect: GridRect, settled: GridRect[]): boolean {
  return (
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.x + rect.w <= PRINT_LAYOUT_COLUMNS &&
    rect.y + rect.h <= PRINT_LAYOUT_ROWS &&
    !settled.some((other) => overlaps(rect, other))
  )
}

/** The free spot of that size nearest to `from`; ties go up, then left. */
function nearestSpot(from: GridRect, w: number, h: number, settled: GridRect[]): GridRect | null {
  let best: GridRect | null = null
  let bestDistance = Infinity
  for (let y = 0; y + h <= PRINT_LAYOUT_ROWS; y++) {
    for (let x = 0; x + w <= PRINT_LAYOUT_COLUMNS; x++) {
      const distance = Math.abs(x - from.x) + Math.abs(y - from.y)
      if (distance < bestDistance && isFree({ x, y, w, h }, settled)) {
        best = { x, y, w, h }
        bestDistance = distance
      }
    }
  }
  return best
}

/** Every size from `max` down to the block's minimum, largest area first. */
function sizesDownFrom(max: { w: number; h: number }, spec: PrintLayoutSpec): Array<{ w: number; h: number }> {
  const sizes: Array<{ w: number; h: number }> = []
  for (let w = max.w; w >= spec.minW; w--) {
    for (let h = max.h; h >= spec.minH; h--) sizes.push({ w, h })
  }
  return sizes.sort((a, b) => b.w * b.h - a.w * a.h || b.w - a.w)
}

function relocateSmaller(block: GridRect, spec: PrintLayoutSpec, settled: GridRect[]): GridRect | null {
  for (const size of sizesDownFrom(block, spec)) {
    if (size.w === block.w && size.h === block.h) continue
    const spot = nearestSpot(block, size.w, size.h, settled)
    if (spot) return spot
  }
  return null
}

/**
 * Cuts the run-over strip off the side of `block` that `over` came in from,
 * keeping the block at or above its minimum; of the possible cuts, the one
 * that leaves the most.
 */
function trim(block: GridRect, over: GridRect, spec: PrintLayoutSpec, settled: GridRect[]): GridRect | null {
  const left = Math.max(block.x, over.x)
  const top = Math.max(block.y, over.y)
  const right = Math.min(block.x + block.w, over.x + over.w)
  const bottom = Math.min(block.y + block.h, over.y + over.h)
  const cuts: GridRect[] = []
  if (top === block.y) cuts.push({ ...block, y: bottom, h: block.y + block.h - bottom })
  if (bottom === block.y + block.h) cuts.push({ ...block, h: top - block.y })
  if (left === block.x) cuts.push({ ...block, x: right, w: block.x + block.w - right })
  if (right === block.x + block.w) cuts.push({ ...block, w: left - block.x })
  let best: GridRect | null = null
  for (const cut of cuts) {
    if (cut.w < spec.minW || cut.h < spec.minH || !isFree(cut, settled)) continue
    if (!best || cut.w * cut.h > best.w * best.h) best = cut
  }
  return best
}

/** Puts `id` at `rect` and settles every block that is now in its way. */
function place(layout: PrintLayout, id: PrintLayoutBlockId, rect: GridRect, mode: Mode): PrintLayout | null {
  const others = normalizePrintLayout(layout).blocks.filter((block) => block.id !== id)
  const kept = others.filter((block) => !overlaps(block, rect))
  const displaced = others.filter((block) => overlaps(block, rect))
  const settled: GridRect[] = [rect, ...kept]
  const blocks: PrintLayoutBlock[] = [{ id, ...rect }, ...kept]
  for (const block of displaced) {
    const spec = printLayoutSpec(block.id)
    if (!spec) return null
    const sameSize = (): GridRect | null => nearestSpot(block, block.w, block.h, settled)
    const trimmed = (): GridRect | null => trim(block, rect, spec, settled)
    const smaller = (): GridRect | null => relocateSmaller(block, spec, settled)
    const attempts = mode === 'move' ? [sameSize, trimmed, smaller] : [trimmed, sameSize, smaller]
    let spot: GridRect | null = null
    for (const attempt of attempts) {
      spot = attempt()
      if (spot) break
    }
    if (!spot) return null
    settled.push(spot)
    blocks.push({ id: block.id, x: spot.x, y: spot.y, w: spot.w, h: spot.h })
  }
  return normalizePrintLayout({ version: PRINT_LAYOUT_VERSION, blocks })
}

function find(layout: PrintLayout, id: PrintLayoutBlockId): PrintLayoutBlock | undefined {
  return layout.blocks.find((block) => block.id === id)
}

/**
 * Moves a block so its top-left cell is at (x, y), clamped into the sheet.
 * `null` when the block is not on the sheet or nothing can make room.
 */
export function moveBlock(
  layout: PrintLayout,
  id: PrintLayoutBlockId,
  x: number,
  y: number,
): PrintLayout | null {
  const block = find(layout, id)
  if (!block) return null
  const rect: GridRect = {
    x: clamp(x, 0, PRINT_LAYOUT_COLUMNS - block.w),
    y: clamp(y, 0, PRINT_LAYOUT_ROWS - block.h),
    w: block.w,
    h: block.h,
  }
  return place(layout, id, rect, 'move')
}

/**
 * Gives a block a new rectangle, clamped to the sheet and to the block's
 * minimum size. `null` when the neighbors it grows into cannot give way.
 */
export function resizeBlock(
  layout: PrintLayout,
  id: PrintLayoutBlockId,
  rect: GridRect,
): PrintLayout | null {
  const spec = printLayoutSpec(id)
  if (!spec || !find(layout, id)) return null
  const x = clamp(rect.x, 0, PRINT_LAYOUT_COLUMNS - spec.minW)
  const y = clamp(rect.y, 0, PRINT_LAYOUT_ROWS - spec.minH)
  return place(
    layout,
    id,
    {
      x,
      y,
      w: clamp(rect.w, spec.minW, PRINT_LAYOUT_COLUMNS - x),
      h: clamp(rect.h, spec.minH, PRINT_LAYOUT_ROWS - y),
    },
    'resize',
  )
}

/** Switches a block off. `null` for a required block or one already off. */
export function removeBlock(layout: PrintLayout, id: PrintLayoutBlockId): PrintLayout | null {
  const spec = printLayoutSpec(id)
  if (!spec || spec.required || !find(layout, id)) return null
  return normalizePrintLayout({
    version: PRINT_LAYOUT_VERSION,
    blocks: layout.blocks.filter((block) => block.id !== id),
  })
}

/**
 * Switches a block back on: where and as large as the default has it when that
 * is free, otherwise the largest size that fits (down to its minimum) at the
 * first free spot in reading order. `null` when there is no room, or it is on.
 */
export function addBlock(layout: PrintLayout, id: PrintLayoutBlockId): PrintLayout | null {
  const spec = printLayoutSpec(id)
  const preferred = find(defaultPrintLayout(), id)
  if (!spec || !preferred || find(layout, id)) return null
  const settled: GridRect[] = layout.blocks
  let spot: GridRect | null = isFree(preferred, settled) ? preferred : null
  if (!spot) {
    search: for (const size of sizesDownFrom(preferred, spec)) {
      for (let y = 0; y + size.h <= PRINT_LAYOUT_ROWS; y++) {
        for (let x = 0; x + size.w <= PRINT_LAYOUT_COLUMNS; x++) {
          if (isFree({ x, y, ...size }, settled)) {
            spot = { x, y, ...size }
            break search
          }
        }
      }
    }
  }
  if (!spot) return null
  return normalizePrintLayout({
    version: PRINT_LAYOUT_VERSION,
    blocks: [...layout.blocks, { id, x: spot.x, y: spot.y, w: spot.w, h: spot.h }],
  })
}

/** The blocks that are switched off, in sheet order. */
export function offBlocks(layout: PrintLayout): PrintLayoutBlockId[] {
  return PRINT_LAYOUT_SPECS.map((spec) => spec.id).filter((id) => !find(layout, id))
}

/**
 * What the editor opens with: the stored layout, or, for an organization that
 * never saved one, the default without the sections it has switched off.
 */
export function editorStartLayout(stored: PrintLayout | null, sections: PDFSections): PrintLayout {
  if (stored) return normalizePrintLayout(stored)
  const off = new Set<PrintLayoutBlockId>()
  if (!sections.delivery) off.add('delivery')
  if (!sections.billing) off.add('billing')
  if (!sections.shippingAddress) off.add('shippingAddress')
  if (!sections.signatures) off.add('signature')
  const layout = defaultPrintLayout()
  return { ...layout, blocks: layout.blocks.filter((block) => !off.has(block.id)) }
}

/** Whether two layouts place the same blocks in the same cells. */
export function sameLayout(a: PrintLayout, b: PrintLayout): boolean {
  return (
    JSON.stringify(normalizePrintLayout(a).blocks) === JSON.stringify(normalizePrintLayout(b).blocks)
  )
}

/** Undo history of the editor's draft. */
export interface LayoutHistory {
  past: PrintLayout[]
  present: PrintLayout
  future: PrintLayout[]
}

const HISTORY_LIMIT = 100

export function startHistory(layout: PrintLayout): LayoutHistory {
  return { past: [], present: normalizePrintLayout(layout), future: [] }
}

/** Records a change; an equal layout records nothing. */
export function commitLayout(history: LayoutHistory, layout: PrintLayout): LayoutHistory {
  if (sameLayout(history.present, layout)) return history
  return {
    past: [...history.past, history.present].slice(-HISTORY_LIMIT),
    present: normalizePrintLayout(layout),
    future: [],
  }
}

export function undoLayout(history: LayoutHistory): LayoutHistory {
  if (history.past.length === 0) return history
  return {
    past: history.past.slice(0, -1),
    present: history.past[history.past.length - 1],
    future: [history.present, ...history.future],
  }
}

export function redoLayout(history: LayoutHistory): LayoutHistory {
  if (history.future.length === 0) return history
  return {
    past: [...history.past, history.present],
    present: history.future[0],
    future: history.future.slice(1),
  }
}
