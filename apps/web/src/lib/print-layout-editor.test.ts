import { describe, expect, it } from 'vitest'
import {
  addBlock,
  commitLayout,
  editorStartLayout,
  moveBlock,
  offBlocks,
  redoLayout,
  removeBlock,
  resizeBlock,
  sameLayout,
  startHistory,
  undoLayout,
} from '@/lib/print-layout-editor'
import { defaultPrintLayout, validatePrintLayout } from '@/lib/print-layout'
import {
  DEFAULT_PDF_SECTIONS,
  type PrintLayout,
  type PrintLayoutBlock,
  type PrintLayoutBlockId,
} from '@/types/settings'

// The default layout covers every cell of the sheet, which makes it the
// hardest starting point: nothing can move unless something else gives way.
const full = defaultPrintLayout()

function block(layout: PrintLayout | null, id: PrintLayoutBlockId): PrintLayoutBlock | undefined {
  return layout?.blocks.find((b) => b.id === id)
}

function rect(layout: PrintLayout | null, id: PrintLayoutBlockId): number[] | undefined {
  const b = block(layout, id)
  return b && [b.x, b.y, b.w, b.h]
}

function valid(layout: PrintLayout | null): PrintLayout {
  expect(layout).not.toBeNull()
  expect(validatePrintLayout(layout!)).toBeNull()
  return layout!
}

describe('moveBlock', () => {
  it('swaps two neighbors when one is dragged onto the other', () => {
    const moved = valid(moveBlock(full, 'note', 5, 18))
    expect(rect(moved, 'note')).toEqual([5, 18, 4, 4])
    expect(rect(moved, 'shippingAddress')).toEqual([0, 18, 5, 4])
  })

  it('puts the displaced block into the space the moved one left', () => {
    const moved = valid(moveBlock(full, 'finishing', 9, 5))
    expect(rect(moved, 'finishing')).toEqual([9, 5, 3, 4])
    expect(rect(moved, 'parcels')).toEqual([9, 9, 3, 5])
    expect(rect(moved, 'delivery')).toEqual([9, 14, 3, 8])
  })

  it('clamps a target outside the sheet', () => {
    expect(sameLayout(valid(moveBlock(full, 'signature', 7, 40)), full)).toBe(true)
    const withHole = valid(removeBlock(full, 'signature'))
    expect(rect(valid(moveBlock(withHole, 'note', -3, 99)), 'note')).toEqual([0, 20, 4, 4])
  })

  it('shrinks what is in the way when there is no other room, leaving its argument alone', () => {
    const before = JSON.stringify(full)
    // The description spans the sheet: items below can only give up rows.
    const moved = valid(moveBlock(full, 'description', 0, 5))
    expect(rect(moved, 'description')).toEqual([0, 5, 12, 3])
    expect(rect(moved, 'items')).toEqual([0, 8, 9, 7])
    expect(JSON.stringify(full)).toBe(before)
  })

  it('takes only what it covers from the blocks in its way', () => {
    // Paketi dragged into the header: nothing but the date under it has to move.
    const moved = valid(moveBlock(full, 'parcels', 8, 1))
    expect(rect(moved, 'parcels')).toEqual([8, 1, 3, 5])
    expect(rect(moved, 'client')).toEqual([0, 0, 8, 2])
    expect(rect(moved, 'description')).toEqual([0, 2, 8, 3])
    expect(rect(moved, 'items')).toEqual([0, 6, 9, 9])
    // Dorada dropped on the first row of Stavke takes that row, not six of them.
    const dropped = valid(moveBlock(full, 'finishing', 2, 2))
    expect(rect(dropped, 'items')).toEqual([0, 6, 9, 9])
    expect(rect(dropped, 'description')).toEqual([5, 2, 7, 3])
  })

  it('never crushes Stavke for a small move of another block', () => {
    const itemsArea = 9 * 10
    for (const block of full.blocks) {
      if (block.id === 'items') continue
      for (let dx = -3; dx <= 3; dx++) {
        for (let dy = -3; dy <= 3; dy++) {
          const next = moveBlock(full, block.id, block.x + dx, block.y + dy)
          if (!next) continue
          const items = next.blocks.find((b) => b.id === 'items')!
          expect(
            items.w * items.h,
            `${block.id} by ${dx},${dy} leaves items ${items.w}x${items.h}`,
          ).toBeGreaterThanOrEqual(itemsArea * 0.6)
        }
      }
    }
  })

  it('swaps with a taller neighbor instead of refusing', () => {
    // Dorada dragged down by its own height lands inside Način isporuke.
    const moved = valid(moveBlock(full, 'finishing', 9, 14))
    expect(rect(moved, 'finishing')).toEqual([9, 18, 3, 4])
    expect(rect(moved, 'delivery')).toEqual([9, 10, 3, 8])
  })

  it('lets a block walk past its neighbor one cell at a time', () => {
    let layout = full
    for (let step = 0; step < 6; step++) {
      const finishing = block(layout, 'finishing')!
      if (finishing.y > block(layout, 'delivery')!.y) break
      layout = valid(moveBlock(layout, 'finishing', finishing.x, finishing.y + 1))
    }
    expect(block(layout, 'finishing')!.y).toBeGreaterThan(block(layout, 'delivery')!.y)
  })

  it('moves a full-width block past the row of blocks above it', () => {
    const moved = valid(moveBlock(full, 'description', 0, 1))
    expect(rect(moved, 'description')).toEqual([0, 0, 12, 3])
    expect(rect(moved, 'client')).toEqual([0, 3, 9, 2])
    expect(rect(moved, 'issueDate')).toEqual([9, 3, 3, 1])
    expect(rect(moved, 'completionDate')).toEqual([9, 4, 3, 1])
  })

  it('walks past a neighbor in one keyboard step, nobody changing size', () => {
    const stepped = valid(moveBlock(full, 'finishing', 9, 11, { stepPast: true }))
    expect(rect(stepped, 'finishing')).toEqual([9, 18, 3, 4])
    expect(rect(stepped, 'delivery')).toEqual([9, 10, 3, 8])
    // A drag by one cell only pushes the neighbor's edge.
    const dragged = valid(moveBlock(full, 'finishing', 9, 11))
    expect(rect(dragged, 'finishing')).toEqual([9, 11, 3, 4])
    expect(rect(dragged, 'delivery')).toEqual([9, 15, 3, 7])
  })

  it('refuses when what is in the way can neither shrink nor go anywhere', () => {
    // Vrsta dokumenta is as wide as its column; the column beside it is at its
    // narrowest and has no free place of its size.
    expect(moveBlock(full, 'billing', 1, 15)).toBeNull()
    expect(moveBlock(full, 'shippingAddress', 5, 18)).toBeNull()
  })

  it('returns null for a block that is not on the sheet', () => {
    expect(moveBlock(valid(removeBlock(full, 'signature')), 'signature', 0, 0)).toBeNull()
  })
})

describe('resizeBlock', () => {
  it('trims the neighbor it grows into', () => {
    const grown = valid(resizeBlock(full, 'finishing', { x: 9, y: 10, w: 3, h: 6 }))
    expect(rect(grown, 'finishing')).toEqual([9, 10, 3, 6])
    expect(rect(grown, 'delivery')).toEqual([9, 16, 3, 6])
  })

  it('refuses to squeeze a neighbor below its minimum', () => {
    expect(resizeBlock(full, 'finishing', { x: 9, y: 10, w: 3, h: 7 })).not.toBeNull()
    expect(resizeBlock(full, 'finishing', { x: 9, y: 10, w: 3, h: 8 })).toBeNull()
  })

  it('clamps to the minimum size and to the sheet', () => {
    expect(rect(valid(resizeBlock(full, 'finishing', { x: 9, y: 10, w: 1, h: 1 })), 'finishing')).toEqual([
      9, 10, 2, 2,
    ])
    const withHole = valid(removeBlock(full, 'signature'))
    expect(rect(valid(resizeBlock(withHole, 'note', { x: 0, y: 18, w: 4, h: 30 })), 'note')).toEqual([
      0, 18, 4, 6,
    ])
  })
})

describe('switching blocks off and on', () => {
  it('never removes a required block', () => {
    expect(removeBlock(full, 'items')).toBeNull()
    expect(removeBlock(full, 'client')).toBeNull()
  })

  it('brings a block back where the default has it when that is free', () => {
    const off = valid(removeBlock(full, 'signature'))
    expect(offBlocks(off)).toEqual(['signature'])
    expect(offBlocks(full)).toEqual([])
    expect(sameLayout(valid(addBlock(off, 'signature')), full)).toBe(true)
    expect(addBlock(full, 'signature')).toBeNull()
  })

  it('fits a returning block into the hole there is, or says there is none', () => {
    const off = valid(removeBlock(full, 'finishing'))
    const partlyFilled = valid(resizeBlock(off, 'parcels', { x: 9, y: 5, w: 3, h: 7 }))
    expect(rect(valid(addBlock(partlyFilled, 'finishing')), 'finishing')).toEqual([9, 12, 3, 2])
    const filled = valid(resizeBlock(off, 'parcels', { x: 9, y: 5, w: 3, h: 9 }))
    expect(addBlock(filled, 'finishing')).toBeNull()
  })
})

describe('editorStartLayout', () => {
  it('opens a stored layout as it is, in reading order', () => {
    const stored: PrintLayout = { version: 1, blocks: [...full.blocks].reverse() }
    expect(editorStartLayout(stored, DEFAULT_PDF_SECTIONS)).toEqual(full)
  })

  it('starts from the default without the sections the organization switched off', () => {
    const start = editorStartLayout(null, {
      ...DEFAULT_PDF_SECTIONS,
      signatures: false,
      delivery: false,
    })
    expect(offBlocks(start)).toEqual(['delivery', 'signature'])
    expect(validatePrintLayout(start)).toBeNull()
    expect(editorStartLayout(null, DEFAULT_PDF_SECTIONS)).toEqual(full)
  })
})

describe('history', () => {
  it('commits, undoes and redoes', () => {
    const a = full
    const b = valid(removeBlock(a, 'signature'))
    const c = valid(removeBlock(b, 'billing'))
    let history = startHistory(a)
    expect(undoLayout(history)).toBe(history)
    expect(redoLayout(history)).toBe(history)

    history = commitLayout(history, b)
    history = commitLayout(history, c)
    expect(history.present).toEqual(c)
    expect(history.past).toHaveLength(2)

    history = undoLayout(history)
    expect(history.present).toEqual(b)
    history = undoLayout(history)
    expect(history.present).toEqual(a)
    history = redoLayout(history)
    expect(history.present).toEqual(b)

    // A new change drops what could have been redone.
    history = commitLayout(history, a)
    expect(history.future).toHaveLength(0)
    expect(redoLayout(history)).toBe(history)
  })

  it('adds nothing for an equal layout and forgets the oldest steps', () => {
    let history = startHistory(full)
    expect(commitLayout(history, { version: 1, blocks: [...full.blocks].reverse() })).toBe(history)
    const withHole = valid(removeBlock(full, 'signature'))
    for (let i = 0; i < 130; i++) {
      history = commitLayout(history, i % 2 === 0 ? withHole : full)
    }
    expect(history.past).toHaveLength(100)
  })
})

describe('whatever the user does', () => {
  // Small deterministic generator (mulberry32) so a failure reproduces.
  function generator(seed: number): () => number {
    let a = seed
    return () => {
      a = (a + 0x6d2b79f5) | 0
      let t = Math.imul(a ^ (a >>> 15), 1 | a)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  it('the result is a valid layout or a refusal, and most small changes succeed', () => {
    const random = generator(20261228)
    const pick = (n: number) => Math.floor(random() * n)
    const step = () => pick(7) - 3
    let layout = full
    let succeeded = 0
    for (let i = 0; i < 300; i++) {
      const target = layout.blocks[pick(layout.blocks.length)]
      const next =
        random() < 0.5
          ? moveBlock(layout, target.id, target.x + step(), target.y + step())
          : resizeBlock(layout, target.id, {
              x: target.x,
              y: target.y,
              w: target.w + step(),
              h: target.h + step(),
            })
      if (next === null) continue
      expect(validatePrintLayout(next), `step ${i}: ${target.id}`).toBeNull()
      expect(next.blocks.map((b) => b.id).sort()).toEqual(layout.blocks.map((b) => b.id).sort())
      layout = next
      succeeded++
    }
    expect(succeeded).toBeGreaterThanOrEqual(100)
  })
})
