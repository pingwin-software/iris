import { describe, expect, it } from 'vitest'
import { cellDelta, resizedRect } from './print-layout-pointer'

describe('pointer math of the layout editor', () => {
  it('turns pixels into whole cells, to the nearest one', () => {
    expect(cellDelta(0, 60)).toBe(0)
    expect(cellDelta(29, 60)).toBe(0)
    expect(cellDelta(31, 60)).toBe(1)
    expect(cellDelta(-95, 60)).toBe(-2)
    // A sheet that has not been measured yet moves nothing.
    expect(cellDelta(40, 0)).toBe(0)
  })

  const start = { x: 4, y: 6, w: 5, h: 4 }
  const min = { w: 3, h: 2 }

  it('moves only the dragged edge', () => {
    expect(resizedRect(start, 'e', 2, 9, min)).toEqual({ x: 4, y: 6, w: 7, h: 4 })
    expect(resizedRect(start, 's', 9, 3, min)).toEqual({ x: 4, y: 6, w: 5, h: 7 })
    expect(resizedRect(start, 'w', -2, 0, min)).toEqual({ x: 2, y: 6, w: 7, h: 4 })
    expect(resizedRect(start, 'n', 0, 1, min)).toEqual({ x: 4, y: 7, w: 5, h: 3 })
    expect(resizedRect(start, 'nw', -1, -2, min)).toEqual({ x: 3, y: 4, w: 6, h: 6 })
    expect(resizedRect(start, 'se', 1, 1, min)).toEqual({ x: 4, y: 6, w: 6, h: 5 })
  })

  it('stops at the minimum instead of pushing the block along', () => {
    expect(resizedRect(start, 'w', 9, 0, min)).toEqual({ x: 6, y: 6, w: 3, h: 4 })
    expect(resizedRect(start, 'n', 0, 9, min)).toEqual({ x: 4, y: 8, w: 5, h: 2 })
    expect(resizedRect(start, 'e', -9, 0, min)).toEqual({ x: 4, y: 6, w: 3, h: 4 })
    expect(resizedRect(start, 's', 0, -9, min)).toEqual({ x: 4, y: 6, w: 5, h: 2 })
  })

  it('stops the top and left edges at the edge of the sheet', () => {
    expect(resizedRect(start, 'w', -9, 0, min)).toEqual({ x: 0, y: 6, w: 9, h: 4 })
    expect(resizedRect(start, 'n', 0, -9, min)).toEqual({ x: 4, y: 0, w: 5, h: 10 })
  })
})
