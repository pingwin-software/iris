// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { PrintLayoutCanvas } from './PrintLayoutCanvas'
import { defaultPrintLayout, validatePrintLayout } from '@/lib/print-layout'
import { builtInSampleOrder } from '@/lib/print-layout-samples'
import { sr } from '@/i18n/locales/sr'
import type { PrintLayout, PrintLayoutBlockId } from '@/types/settings'
import '@/i18n'

vi.mock('@/hooks/useEnumValues', () => ({ useEnumValues: () => ({ values: [] }) }))

const names = sr.settings.printLayout.blocks
// jsdom lays nothing out: give the handle layer a size, 100 px a cell.
const CELL = 100

const handle = (id: PrintLayoutBlockId): HTMLElement => screen.getByRole('group', { name: names[id] })
const placement = (id: PrintLayoutBlockId): string =>
  `${handle(id).style.gridColumn} | ${handle(id).style.gridRow}`
const order = (): string[] =>
  screen.getAllByRole('group').map((element) => element.dataset.handle ?? '')
const ghost = (): Element | null => document.querySelector('.border-dashed')

function open(): { onChange: ReturnType<typeof vi.fn<(next: PrintLayout | null) => void>> } {
  const onChange = vi.fn<(next: PrintLayout | null) => void>()
  render(
    <PrintLayoutCanvas
      layout={defaultPrintLayout()}
      order={builtInSampleOrder()}
      editable
      selected={null}
      onSelect={() => {}}
      onChange={onChange}
    />,
  )
  return { onChange }
}

/** Presses on a block and moves by whole cells, the button still down. */
function drag(id: PrintLayoutBlockId, cellsRight: number, cellsDown: number): HTMLElement {
  const element = handle(id)
  fireEvent.pointerDown(element, { pointerId: 1, button: 0, buttons: 1, clientX: 50, clientY: 50 })
  fireEvent.pointerMove(element, {
    pointerId: 1,
    buttons: 1,
    clientX: 50 + cellsRight * CELL,
    clientY: 50 + cellsDown * CELL,
  })
  return element
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 12 * CELL,
    bottom: 24 * CELL,
    width: 12 * CELL,
    height: 24 * CELL,
    toJSON: () => ({}),
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('PrintLayoutCanvas', () => {
  it('previews a drag and hands over the layout on release', () => {
    const { onChange } = open()
    const element = drag('note', 5, 0)
    // The preview: Napomena and Adresa za dostavu have traded places.
    expect(placement('note')).toBe('6 / span 4 | 19 / span 4')
    expect(placement('shippingAddress')).toBe('1 / span 5 | 19 / span 4')
    expect(onChange).not.toHaveBeenCalled()

    fireEvent.pointerUp(element, { pointerId: 1 })
    expect(onChange).toHaveBeenCalledTimes(1)
    const next = onChange.mock.calls[0][0]!
    expect(validatePrintLayout(next)).toBeNull()
    expect(next.blocks.find((block) => block.id === 'note')).toMatchObject({ x: 5, y: 18 })
    // The canvas shows what it is given: the page has not taken the change yet.
    expect(placement('note')).toBe('1 / span 4 | 19 / span 4')
  })

  it('keeps every handle in its place in the document while blocks trade places', () => {
    open()
    const before = order()
    // Dorada goes below Način isporuke: their reading order flips.
    drag('finishing', 0, 4)
    expect(placement('finishing')).toBe('10 / span 3 | 19 / span 4')
    expect(placement('delivery')).toBe('10 / span 3 | 11 / span 8')
    // A handle that moved in the document would lose the pointer it captured.
    expect(order()).toEqual(before)
  })

  it('resizes by an edge, trimming the neighbor', () => {
    const { onChange } = open()
    const grip = handle('finishing').querySelector<HTMLElement>('[data-grip="s"]')!
    fireEvent.pointerDown(grip, { pointerId: 1, button: 0, buttons: 1, clientX: 50, clientY: 50 })
    fireEvent.pointerMove(grip, { pointerId: 1, buttons: 1, clientX: 50, clientY: 50 + 2 * CELL })
    expect(placement('finishing')).toBe('10 / span 3 | 11 / span 6')
    expect(placement('delivery')).toBe('10 / span 3 | 17 / span 6')
    fireEvent.pointerUp(grip, { pointerId: 1 })
    expect(onChange.mock.calls[0][0]!.blocks.find((block) => block.id === 'finishing')).toMatchObject({ h: 6 })
  })

  it('marks a target there is no room for and reports the refusal on release', () => {
    const { onChange } = open()
    // Vrsta dokumenta is as wide as its column: one cell right runs into a full one.
    const element = drag('billing', 1, 0)
    expect(placement('billing')).toBe('1 / span 9 | 16 / span 3')
    expect(ghost()).not.toBeNull()
    fireEvent.pointerUp(element, { pointerId: 1 })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith(null)
    expect(ghost()).toBeNull()
  })

  it('applies nothing when the drag is cancelled', () => {
    const { onChange } = open()
    const element = drag('note', 5, 0)
    fireEvent.pointerCancel(element, { pointerId: 1 })
    expect(placement('note')).toBe('1 / span 4 | 19 / span 4')
    fireEvent.pointerUp(element, { pointerId: 1 })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('ends the drag when the browser takes the pointer away', () => {
    const { onChange } = open()
    const element = drag('note', 5, 0)
    fireEvent.lostPointerCapture(element, { pointerId: 1 })
    expect(placement('note')).toBe('1 / span 4 | 19 / span 4')
    // Whatever the pointer does next is not that drag any more.
    fireEvent.pointerMove(element, { pointerId: 1, buttons: 1, clientX: 350, clientY: 50 })
    expect(placement('note')).toBe('1 / span 4 | 19 / span 4')
    fireEvent.pointerUp(element, { pointerId: 1 })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('ends the drag on a move with no button down (a release it never saw)', () => {
    const { onChange } = open()
    const element = drag('note', 5, 0)
    fireEvent.pointerMove(element, { pointerId: 1, buttons: 0, clientX: 250, clientY: 50 })
    expect(placement('note')).toBe('1 / span 4 | 19 / span 4')
    fireEvent.click(element)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('steps past a neighbor with the arrow keys instead of wearing it down', () => {
    const { onChange } = open()
    fireEvent.keyDown(handle('finishing'), { key: 'ArrowDown' })
    const next = onChange.mock.calls[0][0]!
    expect(next.blocks.find((block) => block.id === 'finishing')).toMatchObject({ y: 18, h: 4 })
    expect(next.blocks.find((block) => block.id === 'delivery')).toMatchObject({ y: 10, h: 8 })
  })

  it('shows the built-in sheet, without handles, when it has no layout to show', () => {
    const { container } = render(
      <PrintLayoutCanvas
        layout={null}
        order={builtInSampleOrder()}
        editable={false}
        selected={null}
        onSelect={() => {}}
        onChange={() => {}}
      />,
    )
    expect(container.querySelector('.work-order-print-sheet-screen')).not.toBeNull()
    expect(container.querySelector('.work-order-print-grid')).toBeNull()
    expect(screen.queryAllByRole('group')).toEqual([])
  })
})
