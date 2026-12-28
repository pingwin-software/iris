/** Pure pointer math of the print layout editor (D-031). */
import type { GridRect } from '@/lib/print-layout-editor'

/** The edge or corner of a block a resize drags. */
export type Grip = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

export const GRIPS: readonly Grip[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']

/** A drag distance in pixels as a number of whole cells, to the nearest one. */
export function cellDelta(pixels: number, cellSize: number): number {
  if (!(cellSize > 0)) return 0
  // `+ 0` turns a negative zero into zero.
  return Math.round(pixels / cellSize) + 0
}

/**
 * The rectangle a block gets when `grip` is dragged by (dx, dy) cells. Only
 * the dragged edges move; they stop at the block's minimum size and, for the
 * top and left edges, at the edge of the sheet (the engine clamps the rest).
 */
export function resizedRect(
  start: GridRect,
  grip: Grip,
  dx: number,
  dy: number,
  min: { w: number; h: number },
): GridRect {
  const rect = { ...start }
  if (grip.includes('e')) rect.w = Math.max(min.w, start.w + dx)
  if (grip.includes('s')) rect.h = Math.max(min.h, start.h + dy)
  if (grip.includes('w')) {
    const shift = Math.min(Math.max(dx, -start.x), start.w - min.w)
    rect.x = start.x + shift
    rect.w = start.w - shift
  }
  if (grip.includes('n')) {
    const shift = Math.min(Math.max(dy, -start.y), start.h - min.h)
    rect.y = start.y + shift
    rect.h = start.h - shift
  }
  return rect
}
