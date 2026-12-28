// @vitest-environment jsdom
import { useContext, useEffect, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import '@testing-library/jest-dom/vitest'
import Page from './PrintLayoutPage'
import { OrganizationContext } from '@/contexts/OrganizationContext'
import { createFixtureApi } from '@/lib/fixture-api'
import { defaultPrintLayout } from '@/lib/print-layout'
import { sr } from '@/i18n/locales/sr'
import {
  DEFAULT_PDF_SECTIONS,
  type PDFSections,
  type PrintLayout,
  type PrintLayoutBlockId,
} from '@/types/settings'
import '@/i18n'

vi.mock('@/hooks/useEnumValues', () => ({ useEnumValues: () => ({ values: [] }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const text = sr.settings.printLayout
const names = text.blocks

/** What the organization context ended up holding, for assertions. */
const stored: { printLayout: PrintLayout | null; pdfSections: PDFSections } = {
  printLayout: null,
  pdfSections: DEFAULT_PDF_SECTIONS,
}

function Harness({
  printLayout = null,
  pdfSections = DEFAULT_PDF_SECTIONS,
}: {
  printLayout?: PrintLayout | null
  pdfSections?: PDFSections
}): React.JSX.Element {
  const defaults = useContext(OrganizationContext)
  const [layout, setLayout] = useState(printLayout)
  const [sections, setSections] = useState(pdfSections)
  useEffect(() => {
    stored.printLayout = layout
    stored.pdfSections = sections
  }, [layout, sections])
  return (
    <MemoryRouter>
      <OrganizationContext
        value={{
          ...defaults,
          printLayout: layout,
          setPrintLayout: setLayout,
          pdfSections: sections,
          setPdfSections: setSections,
        }}
      >
        <Page />
      </OrganizationContext>
    </MemoryRouter>
  )
}

function stubScreen(wide: boolean): void {
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        matches: query.includes('min-width') ? wide : false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  )
}

let api: Window['api']

beforeEach(() => {
  api = createFixtureApi()
  vi.stubGlobal('api', api)
  stubScreen(true)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const handle = (id: PrintLayoutBlockId): HTMLElement =>
  screen.getByRole('group', { name: names[id] })
const placement = (id: PrintLayoutBlockId): string =>
  `${handle(id).style.gridColumn} | ${handle(id).style.gridRow}`
const removeLabel = (id: PrintLayoutBlockId): string => text.tray.remove.replace('{{name}}', names[id])
const addLabel = (id: PrintLayoutBlockId): string => text.tray.add.replace('{{name}}', names[id])
const button = (name: string): HTMLElement => screen.getByRole('button', { name })

describe('PrintLayoutPage', () => {
  it('shows a handle for every block of the default layout and the sheet behind them', async () => {
    const { container } = render(<Harness />)
    for (const block of defaultPrintLayout().blocks) {
      expect(handle(block.id)).toBeInTheDocument()
    }
    expect(placement('client')).toBe('1 / span 9 | 1 / span 2')
    expect(container.querySelector('.work-order-print-sheet-screen .work-order-print-grid')).not.toBeNull()
    expect(screen.getByText(text.card.stateBuiltIn)).toBeInTheDocument()
    expect(button(text.actions.save)).toBeDisabled()
    await waitFor(() => expect(screen.getByText(text.tray.empty)).toBeInTheDocument())
  })

  it('opens with the blocks of switched-off sections in the tray', () => {
    render(<Harness pdfSections={{ ...DEFAULT_PDF_SECTIONS, signatures: false }} />)
    expect(screen.queryByRole('group', { name: names.signature })).not.toBeInTheDocument()
    expect(button(addLabel('signature'))).toBeInTheDocument()
  })

  it('switches an optional block off and back on, and never offers that for a required one', () => {
    render(<Harness />)
    expect(within(handle('client')).queryByRole('button')).not.toBeInTheDocument()
    fireEvent.click(button(removeLabel('signature')))
    expect(screen.queryByRole('group', { name: names.signature })).not.toBeInTheDocument()
    fireEvent.click(button(addLabel('signature')))
    expect(placement('signature')).toBe('1 / span 12 | 23 / span 2')
  })

  it('says so when a block has nowhere to go, and leaves the layout alone', () => {
    render(<Harness />)
    const before = placement('signature')
    fireEvent.keyDown(handle('signature'), { key: 'ArrowDown' })
    expect(placement('signature')).toBe(before)
    expect(screen.getByRole('status')).toHaveTextContent(text.messages.noRoom)
    expect(button(text.actions.save)).toBeDisabled()
  })

  it('moves and resizes with the keyboard, and undoes and redoes', () => {
    render(<Harness />)
    fireEvent.click(button(removeLabel('signature')))
    fireEvent.keyDown(handle('note'), { key: 'ArrowDown' })
    expect(placement('note')).toBe('1 / span 4 | 20 / span 4')
    fireEvent.keyDown(handle('note'), { key: 'ArrowDown', shiftKey: true })
    expect(placement('note')).toBe('1 / span 4 | 20 / span 5')

    fireEvent.click(button(text.actions.undo))
    expect(placement('note')).toBe('1 / span 4 | 20 / span 4')
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true })
    expect(placement('note')).toBe('1 / span 4 | 19 / span 4')
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true, shiftKey: true })
    expect(placement('note')).toBe('1 / span 4 | 20 / span 4')
    fireEvent.click(button(text.actions.redo))
    expect(placement('note')).toBe('1 / span 4 | 20 / span 5')

    fireEvent.keyDown(handle('billing'), { key: 'Delete' })
    expect(button(addLabel('billing'))).toBeInTheDocument()
  })

  it('warns that data of a switched-off block will not print', async () => {
    // No orders yet: the built-in sample, which has a Dorada text.
    vi.spyOn(api, 'getWorkOrders').mockResolvedValue({ items: [], total: 0 })
    render(<Harness />)
    await waitFor(() => expect(screen.getByText(text.warnings.none)).toBeInTheDocument())
    fireEvent.click(button(removeLabel('finishing')))
    expect(
      screen.getByText(text.warnings.hidden.replace('{{name}}', names.finishing)),
    ).toBeInTheDocument()
    // A blank order has nothing a switched-off block could lose.
    fireEvent.click(screen.getByRole('radio', { name: text.sample.blank }))
    expect(screen.getByText(text.warnings.none)).toBeInTheDocument()
  })

  it('saves the draft, updates the organization and stops being dirty', async () => {
    const update = vi.spyOn(api, 'updateSettings')
    render(<Harness />)
    fireEvent.click(button(removeLabel('signature')))
    fireEvent.click(button(text.actions.save))
    await waitFor(() => expect(stored.printLayout).not.toBeNull())
    const sent = update.mock.calls[0][0].printLayout
    expect(sent?.blocks.map((b) => b.id)).not.toContain('signature')
    expect(sent?.blocks).toHaveLength(11)
    expect(stored.pdfSections.signatures).toBe(false)
    expect(screen.getByText(text.card.stateCustom)).toBeInTheDocument()
    await waitFor(() => expect(button(text.actions.save)).toBeDisabled())
  })

  it('keeps the draft and the organization as they were when saving fails', async () => {
    vi.spyOn(api, 'updateSettings').mockRejectedValue(new Error('Blokovi u rasporedu naloga se preklapaju.'))
    const { toast } = await import('sonner')
    render(<Harness />)
    fireEvent.click(button(removeLabel('signature')))
    fireEvent.click(button(text.actions.save))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(vi.mocked(toast.error).mock.calls[0][0]).toContain('Blokovi u rasporedu naloga se preklapaju.')
    expect(stored.printLayout).toBeNull()
    expect(button(addLabel('signature'))).toBeInTheDocument()
    expect(button(text.actions.save)).toBeEnabled()
  })

  it('asks before going back to the built-in sheet, then clears the stored layout', async () => {
    const layout = defaultPrintLayout()
    await api.updateSettings({ printLayout: layout })
    const update = vi.spyOn(api, 'updateSettings')
    render(<Harness printLayout={layout} />)
    fireEvent.click(button(text.actions.reset))
    expect(update).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: text.resetDialog.confirm }))
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({ printLayout: null, pdfSections: DEFAULT_PDF_SECTIONS }),
    )
    await waitFor(() => expect(screen.getByText(text.card.stateBuiltIn)).toBeInTheDocument())
    expect(stored.printLayout).toBeNull()
  })

  it('brings back every block when resetting an organization with sections switched off', async () => {
    const update = vi.spyOn(api, 'updateSettings')
    render(<Harness pdfSections={{ ...DEFAULT_PDF_SECTIONS, signatures: false }} />)
    fireEvent.click(button(text.actions.reset))
    fireEvent.click(await screen.findByRole('button', { name: text.resetDialog.confirm }))
    await waitFor(() => expect(handle('signature')).toBeInTheDocument())
    expect(update.mock.calls[0][0].pdfSections?.signatures).toBe(true)
    expect(stored.pdfSections.signatures).toBe(true)
  })

  it('has nothing to reset while the built-in sheet is in use and nothing changed', () => {
    render(<Harness />)
    expect(button(text.actions.reset)).toBeDisabled()
  })

  it('only shows the sheet on a narrow screen', () => {
    stubScreen(false)
    const { container } = render(<Harness />)
    expect(screen.getByText(text.narrow)).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: names.client })).not.toBeInTheDocument()
    expect(container.querySelector('.work-order-print-sheet-screen')).not.toBeNull()
    expect(screen.queryByRole('button', { name: text.actions.save })).not.toBeInTheDocument()
  })
})
