/**
 * Editing an organization's print layout (D-031): every change the editor can
 * make goes through here, and every function returns a layout the rules accept
 * or `null` when the change is impossible. Nothing is mutated.
 *
 * The default layout covers the whole sheet, so a block can only move or grow
 * if what it lands on gives way. In order of preference:
 *
 * 1. the target cells are free: the block just goes there;
 * 2. a moved block that got past the middle of what lay in its direction
 *    trades places with it (everything between slides into the space it left),
 *    nobody changing size;
 * 3. every block in the way keeps the largest part of itself that is not
 *    covered (it loses only what was run over);
 * 4. the trade of step 2 before the middle, when step 3 would squeeze a block
 *    under its minimum and the trade lands the block near where it was put;
 * 5. blocks that cannot be trimmed move to the nearest free spot, at their
 *    size or down to half of it.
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

/** The nearest free spot at a smaller size, never under half the block's area. */
function relocateSmaller(block: GridRect, spec: PrintLayoutSpec, settled: GridRect[]): GridRect | null {
  for (const size of sizesDownFrom(block, spec)) {
    if (size.w === block.w && size.h === block.h) continue
    if (size.w * size.h * 2 < block.w * block.h) break
    const spot = nearestSpot(block, size.w, size.h, settled)
    if (spot) return spot
  }
  return null
}

/**
 * What is left of `block` once `over` lies on it: the largest of the four
 * strips beside the covered cells (above, below, left, right) that is still at
 * or above the block's minimum. `null` when none is.
 */
function trim(block: GridRect, over: GridRect, spec: PrintLayoutSpec): GridRect | null {
  const left = Math.max(block.x, over.x)
  const top = Math.max(block.y, over.y)
  const right = Math.min(block.x + block.w, over.x + over.w)
  const bottom = Math.min(block.y + block.h, over.y + over.h)
  const strips: GridRect[] = [
    { ...block, h: top - block.y },
    { ...block, y: bottom, h: block.y + block.h - bottom },
    { ...block, w: left - block.x },
    { ...block, x: right, w: block.x + block.w - right },
  ]
  let best: GridRect | null = null
  for (const strip of strips) {
    if (strip.w < spec.minW || strip.h < spec.minH) continue
    if (!best || strip.w * strip.h > best.w * best.h) best = strip
  }
  return best
}

function transposed<T extends GridRect>(rect: T): T {
  return { ...rect, x: rect.y, y: rect.x, w: rect.h, h: rect.w }
}

interface Trade {
  /** Whether the moved block got past the middle of what it trades with. */
  past: boolean
  /** Whether it lands within its own length of where it was asked to go. */
  near: boolean
  blocks: PrintLayoutBlock[]
}

/**
 * The moved block trading places, up or down, with what lies in its way:
 * those blocks (and any between them and where it started) slide by its
 * height into the space it left, and it lands on their far side. `null` when
 * something in the way is not wholly on that side, or the slide has no room.
 */
function tradeVertically(
  others: PrintLayoutBlock[],
  self: PrintLayoutBlock,
  to: GridRect,
  columns: number,
  rows: number,
): Trade | null {
  if (to.y === self.y) return null
  const down = to.y > self.y
  const beyond = (block: GridRect): boolean =>
    down ? block.y >= self.y + self.h : block.y + block.h <= self.y
  const span = (blocks: GridRect[]): { low: number; high: number } => ({
    low: Math.min(...blocks.map((block) => block.y)),
    high: Math.max(...blocks.map((block) => block.y + block.h)),
  })
  let group = others.filter((block) => overlaps(block, to))
  if (group.length === 0) return null
  // Everything between where the block started and the far side of what it
  // hit, in the columns it lands in, has to slide with it.
  for (;;) {
    if (!group.every(beyond)) return null
    const reach = span(group)
    const lane: GridRect = down
      ? { x: to.x, y: self.y + self.h, w: to.w, h: reach.high - (self.y + self.h) }
      : { x: to.x, y: reach.low, w: to.w, h: self.y - reach.low }
    const next = others.filter((block) => overlaps(block, lane))
    if (next.length === group.length) break
    group = next
  }
  const { low, high } = span(group)
  const ids = new Set(group.map((block) => block.id))
  const blocks: PrintLayoutBlock[] = [
    { id: self.id, x: to.x, y: down ? high - self.h : low, w: self.w, h: self.h },
    ...others.map((block) =>
      ids.has(block.id) ? { ...block, y: block.y + (down ? -self.h : self.h) } : block,
    ),
  ]
  const fits = blocks.every(
    (block, index) =>
      block.x >= 0 &&
      block.y >= 0 &&
      block.x + block.w <= columns &&
      block.y + block.h <= rows &&
      blocks.every((other, at) => at <= index || !overlaps(block, other)),
  )
  if (!fits) return null
  const middle = (low + high) / 2
  return {
    past: down ? to.y + to.h >= middle : to.y <= middle,
    near: Math.abs(blocks[0].y - to.y) <= self.h,
    blocks,
  }
}

/** The trades a move allows, along the axis it moved furthest first. */
function trades(others: PrintLayoutBlock[], self: PrintLayoutBlock, to: GridRect): Trade[] {
  const vertical = tradeVertically(others, self, to, PRINT_LAYOUT_COLUMNS, PRINT_LAYOUT_ROWS)
  const sideways = tradeVertically(
    others.map(transposed),
    transposed(self),
    transposed(to),
    PRINT_LAYOUT_ROWS,
    PRINT_LAYOUT_COLUMNS,
  )
  const horizontal = sideways && { ...sideways, blocks: sideways.blocks.map(transposed) }
  const ordered =
    Math.abs(to.y - self.y) >= Math.abs(to.x - self.x) ? [vertical, horizontal] : [horizontal, vertical]
  return ordered.filter((trade): trade is Trade => trade !== null)
}

function built(blocks: PrintLayoutBlock[]): PrintLayout {
  return normalizePrintLayout({
    version: PRINT_LAYOUT_VERSION,
    blocks: blocks.map(({ id, x, y, w, h }) => ({ id, x, y, w, h })),
  })
}

/**
 * Puts `id` at `rect` and settles every block that is now in its way, in the
 * order of preference at the top of this file. `eager` trades places as soon
 * as the block touches a neighbor (keyboard steps, which have no "halfway").
 */
function place(
  layout: PrintLayout,
  id: PrintLayoutBlockId,
  rect: GridRect,
  mode: Mode,
  eager = false,
): PrintLayout | null {
  const all = normalizePrintLayout(layout).blocks
  const self = all.find((block) => block.id === id)
  const others = all.filter((block) => block.id !== id)
  const kept = others.filter((block) => !overlaps(block, rect))
  const displaced = others.filter((block) => overlaps(block, rect))
  const moved: PrintLayoutBlock = { id, ...rect }
  if (displaced.length === 0) return built([moved, ...kept])

  const possible = mode === 'move' && self ? trades(others, self, rect) : []
  const ready = possible.find((trade) => eager || trade.past)
  if (ready) return built(ready.blocks)

  const trimmed: PrintLayoutBlock[] = []
  const stuck: PrintLayoutBlock[] = []
  for (const block of displaced) {
    const spec = printLayoutSpec(block.id)
    if (!spec) return null
    const rest = trim(block, rect, spec)
    if (rest) trimmed.push({ ...rest, id: block.id })
    else stuck.push(block)
  }
  if (stuck.length === 0) return built([moved, ...kept, ...trimmed])
  const close = possible.find((trade) => trade.near)
  if (close) return built(close.blocks)

  // What cannot be trimmed moves, the largest first (it is the hardest to seat).
  const blocks: PrintLayoutBlock[] = [moved, ...kept, ...trimmed]
  for (const block of [...stuck].sort((a, b) => b.w * b.h - a.w * a.h)) {
    const spec = printLayoutSpec(block.id)
    if (!spec) return null
    const spot =
      nearestSpot(block, block.w, block.h, blocks) ?? relocateSmaller(block, spec, blocks)
    if (!spot) return null
    blocks.push({ ...spot, id: block.id })
  }
  return built(blocks)
}

function find(layout: PrintLayout, id: PrintLayoutBlockId): PrintLayoutBlock | undefined {
  return layout.blocks.find((block) => block.id === id)
}

/**
 * Moves a block so its top-left cell is at (x, y), clamped into the sheet.
 * `null` when the block is not on the sheet or nothing can make room.
 * With `stepPast` (a keyboard step) a block that runs into a neighbor trades
 * places with it at once when it can, so walking a block never wears the
 * neighbor down a cell at a time.
 */
export function moveBlock(
  layout: PrintLayout,
  id: PrintLayoutBlockId,
  x: number,
  y: number,
  options: { stepPast?: boolean } = {},
): PrintLayout | null {
  const block = find(layout, id)
  if (!block) return null
  const rect: GridRect = {
    x: clamp(x, 0, PRINT_LAYOUT_COLUMNS - block.w),
    y: clamp(y, 0, PRINT_LAYOUT_ROWS - block.h),
    w: block.w,
    h: block.h,
  }
  return place(layout, id, rect, 'move', options.stepPast === true)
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
