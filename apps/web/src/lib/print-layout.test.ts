import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createFixtureApi } from '@/lib/fixture-api'
import {
  PRINT_LAYOUT_COLUMNS,
  PRINT_LAYOUT_ROWS,
  PRINT_LAYOUT_SPECS,
  defaultPrintLayout,
  derivePdfSections,
  normalizePrintLayout,
  printBlockStyle,
  printLayoutHas,
  validatePrintLayout,
} from '@/lib/print-layout'
import { DEFAULT_PDF_SECTIONS, type PrintLayout } from '@/types/settings'

interface SharedCases {
  default: PrintLayout
  valid: Array<{ name: string; layout: PrintLayout }>
  invalid: Array<{ name: string; layout: PrintLayout; message: string }>
}

// The same file pins the Go rules (iris-api/internal/printlayout), so the two
// implementations cannot drift apart.
const cases = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../../../../iris-api/testdata/print_layout_cases.json', import.meta.url),
    ),
    'utf8',
  ),
) as SharedCases

const without = (layout: PrintLayout, ...ids: string[]): PrintLayout => ({
  ...layout,
  blocks: layout.blocks.filter((block) => !ids.includes(block.id)),
})

describe('print layout rules', () => {
  it('has the default the API has', () => {
    expect(defaultPrintLayout()).toEqual(cases.default)
    expect(validatePrintLayout(defaultPrintLayout())).toBeNull()
  })

  it('accepts and refuses the shared cases with the same messages', () => {
    expect(cases.valid.length).toBeGreaterThan(0)
    expect(cases.invalid.length).toBeGreaterThan(0)
    for (const c of cases.valid) {
      expect(validatePrintLayout(c.layout), c.name).toBeNull()
    }
    for (const c of cases.invalid) {
      expect(validatePrintLayout(c.layout), c.name).toBe(c.message)
    }
  })

  it('covers every cell of the 12 x 24 grid once by default', () => {
    const covered = new Map<string, number>()
    for (const b of defaultPrintLayout().blocks) {
      for (let y = b.y; y < b.y + b.h; y++) {
        for (let x = b.x; x < b.x + b.w; x++) {
          covered.set(`${x},${y}`, (covered.get(`${x},${y}`) ?? 0) + 1)
        }
      }
    }
    expect(covered.size).toBe(PRINT_LAYOUT_COLUMNS * PRINT_LAYOUT_ROWS)
    expect([...covered.values()].every((count) => count === 1)).toBe(true)
  })

  it('lists a spec for every default block', () => {
    expect(PRINT_LAYOUT_SPECS.map((spec) => spec.id).sort()).toEqual(
      defaultPrintLayout().blocks.map((block) => block.id).sort(),
    )
    expect(printLayoutHas(defaultPrintLayout(), 'delivery')).toBe(true)
    expect(printLayoutHas(without(defaultPrintLayout(), 'delivery'), 'delivery')).toBe(false)
  })

  it('normalizes to reading order without touching its argument', () => {
    const shuffled: PrintLayout = { version: 1, blocks: [...defaultPrintLayout().blocks].reverse() }
    const first = shuffled.blocks[0].id
    expect(normalizePrintLayout(shuffled)).toEqual(defaultPrintLayout())
    expect(shuffled.blocks[0].id).toBe(first)
  })

  it('turns a block into the grid placement both renderers print', () => {
    expect(printBlockStyle({ id: 'items', x: 0, y: 5, w: 9, h: 10 })).toEqual({
      gridColumn: '1 / span 9',
      gridRow: '6 / span 10',
    })
  })

  it('derives the section flags from the blocks present, leaving completion alone', () => {
    const current = { ...DEFAULT_PDF_SECTIONS, completion: false }
    expect(derivePdfSections(without(defaultPrintLayout(), 'delivery', 'signature'), current)).toEqual({
      delivery: false,
      billing: true,
      shippingAddress: true,
      completion: false,
      signatures: false,
    })
  })
})

describe('print layout in fixture mode', () => {
  it('stores, derives, refuses and clears like the API', async () => {
    const api = createFixtureApi()
    expect((await api.getSettings()).printLayout).toBeNull()

    const shuffled: PrintLayout = { version: 1, blocks: [...defaultPrintLayout().blocks].reverse() }
    let saved = await api.updateSettings({ printLayout: without(shuffled, 'delivery') })
    expect(saved.printLayout).toEqual(without(defaultPrintLayout(), 'delivery'))
    expect(saved.pdfSections.delivery).toBe(false)
    expect(saved.pdfSections.billing).toBe(true)

    const overlapping = defaultPrintLayout()
    overlapping.blocks[1] = { ...overlapping.blocks[1], x: 0 }
    await expect(api.updateSettings({ printLayout: overlapping })).rejects.toThrow(
      'Blokovi u rasporedu naloga se preklapaju.',
    )

    // A refused layout refuses the whole call, like the API's PUT.
    const before = (await api.getSettings()).firmName
    await expect(
      api.updateSettings({ firmName: 'Should not stick', printLayout: overlapping }),
    ).rejects.toThrow('Blokovi u rasporedu naloga se preklapaju.')
    expect((await api.getSettings()).firmName).toBe(before)

    saved = await api.updateSettings({ firmName: 'Demo d.o.o.' })
    expect(saved.printLayout).not.toBeNull()

    saved = await api.updateSettings({ printLayout: null })
    expect(saved.printLayout).toBeNull()
    expect(saved.pdfSections.delivery).toBe(false)
    expect((await api.getSettings()).printLayout).toBeNull()
  })
})
