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

function Harness(): React.JSX.Element {
  const defaults = useContext(OrganizationContext)
  // The page reads the settings itself; the app's copy starts out as defaults.
  const [layout, setLayout] = useState<PrintLayout | null>(null)
  const [sections, setSections] = useState(DEFAULT_PDF_SECTIONS)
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

beforeEach(async () => {
  api = createFixtureApi()
  vi.stubGlobal('api', api)
  // The fixture store outlives one API object: start every test from the built-in sheet.
  await api.updateSettings({ printLayout: null, pdfSections: DEFAULT_PDF_SECTIONS })
  stubScreen(true)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** Stores the given settings for the organization, opens the editor and waits until it can be used. */
async function open(
  settings: { printLayout?: PrintLayout; pdfSections?: PDFSections } = {},
): Promise<ReturnType<typeof render>> {
  if (settings.pdfSections) await api.updateSettings({ pdfSections: settings.pdfSections })
  if (settings.printLayout) await api.updateSettings({ printLayout: settings.printLayout })
  const view = render(<Harness />)
  await screen.findByRole('group', { name: names.client })
  return view
}

const handle = (id: PrintLayoutBlockId): HTMLElement =>
  screen.getByRole('group', { name: names[id] })
const placement = (id: PrintLayoutBlockId): string =>
  `${handle(id).style.gridColumn} | ${handle(id).style.gridRow}`
const removeLabel = (id: PrintLayoutBlockId): string => text.tray.remove.replace('{{name}}', names[id])
const addLabel = (id: PrintLayoutBlockId): string => text.tray.add.replace('{{name}}', names[id])
const button = (name: string): HTMLElement => screen.getByRole('button', { name })

describe('PrintLayoutPage', () => {
  it('shows a handle for every block of the default layout and the sheet behind them', async () => {
    const { container } = await open()
    for (const block of defaultPrintLayout().blocks) {
      expect(handle(block.id)).toBeInTheDocument()
    }
    expect(placement('client')).toBe('1 / span 9 | 1 / span 2')
    expect(container.querySelector('.work-order-print-sheet-screen .work-order-print-grid')).not.toBeNull()
    expect(screen.getByText(text.card.stateBuiltIn)).toBeInTheDocument()
    expect(button(text.actions.save)).toBeDisabled()
    await waitFor(() => expect(screen.getByText(text.tray.empty)).toBeInTheDocument())
  })

  it('opens with the blocks of switched-off sections in the tray', async () => {
    await open({ pdfSections: { ...DEFAULT_PDF_SECTIONS, signatures: false } })
    expect(screen.queryByRole('group', { name: names.signature })).not.toBeInTheDocument()
    expect(button(addLabel('signature'))).toBeInTheDocument()
  })

  it('switches an optional block off and back on, and never offers that for a required one', async () => {
    await open()
    expect(within(handle('client')).queryByRole('button')).not.toBeInTheDocument()
    fireEvent.click(button(removeLabel('signature')))
    expect(screen.queryByRole('group', { name: names.signature })).not.toBeInTheDocument()
    fireEvent.click(button(addLabel('signature')))
    expect(placement('signature')).toBe('1 / span 12 | 23 / span 2')
  })

  it('says so when a block has nowhere to go, and leaves the layout alone', async () => {
    await open()
    const before = placement('signature')
    fireEvent.keyDown(handle('signature'), { key: 'ArrowDown' })
    expect(placement('signature')).toBe(before)
    expect(screen.getByRole('status')).toHaveTextContent(text.messages.noRoom)
    expect(button(text.actions.save)).toBeDisabled()
  })

  it('moves and resizes with the keyboard, and undoes and redoes', async () => {
    await open()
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
    await open()
    await waitFor(() => expect(screen.getByText(text.warnings.none)).toBeInTheDocument())
    fireEvent.click(button(removeLabel('finishing')))
    expect(
      screen.getByText(text.warnings.hidden.replace('{{name}}', names.finishing)),
    ).toBeInTheDocument()
    // A blank order has nothing a switched-off block could lose.
    fireEvent.click(screen.getByRole('radio', { name: text.sample.blank }))
    expect(screen.getByText(text.warnings.none)).toBeInTheDocument()
  })

  it('keeps the keyboard on a block that was switched off: its way back gets the focus', async () => {
    await open()
    handle('signature').focus()
    fireEvent.keyDown(handle('signature'), { key: 'Delete' })
    await waitFor(() => expect(button(addLabel('signature'))).toHaveFocus())
    // Somebody working elsewhere on the page is left alone.
    button(text.actions.undo).focus()
    fireEvent.click(button(text.actions.undo))
    fireEvent.click(button(text.actions.redo))
    expect(button(addLabel('signature'))).not.toHaveFocus()
  })

  it('takes the reader of a warning to the block it is about', async () => {
    vi.spyOn(api, 'getWorkOrders').mockResolvedValue({ items: [], total: 0 })
    await open()
    await waitFor(() => expect(screen.getByText(text.warnings.none)).toBeInTheDocument())
    fireEvent.click(button(removeLabel('finishing')))
    // The block is off the sheet: its warning leads to the button that brings it back.
    fireEvent.click(button(text.warnings.hidden.replace('{{name}}', names.finishing)))
    expect(button(addLabel('finishing'))).toHaveFocus()
  })

  it('saves the draft, updates the organization and stops being dirty', async () => {
    const update = vi.spyOn(api, 'updateSettings')
    await open()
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
    await open()
    fireEvent.click(button(removeLabel('signature')))
    fireEvent.click(button(text.actions.save))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(vi.mocked(toast.error).mock.calls[0][0]).toContain('Blokovi u rasporedu naloga se preklapaju.')
    expect(stored.printLayout).toBeNull()
    expect(button(addLabel('signature'))).toBeInTheDocument()
    expect(button(text.actions.save)).toBeEnabled()
  })

  it('asks before going back to the built-in sheet, then clears the stored layout', async () => {
    await open({ printLayout: defaultPrintLayout() })
    // The app's copy was stale (no layout); opening the editor refreshed it.
    expect(screen.getByText(text.card.stateCustom)).toBeInTheDocument()
    expect(stored.printLayout).not.toBeNull()
    const update = vi.spyOn(api, 'updateSettings')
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
    await open({ pdfSections: { ...DEFAULT_PDF_SECTIONS, signatures: false } })
    const update = vi.spyOn(api, 'updateSettings')
    fireEvent.click(button(text.actions.reset))
    fireEvent.click(await screen.findByRole('button', { name: text.resetDialog.confirm }))
    await waitFor(() => expect(handle('signature')).toBeInTheDocument())
    expect(update.mock.calls[0][0].pdfSections?.signatures).toBe(true)
    expect(stored.pdfSections.signatures).toBe(true)
  })

  it('has nothing to reset while the built-in sheet is in use and nothing changed', async () => {
    await open()
    expect(button(text.actions.reset)).toBeDisabled()
  })

  it('cannot be edited or saved until the settings are loaded, and offers to try again', async () => {
    const load = vi.spyOn(api, 'getSettings').mockRejectedValue(new Error('offline'))
    render(<Harness />)
    expect(await screen.findByRole('alert')).toHaveTextContent(text.messages.loadError)
    // Nothing to grab: a draft made from the defaults could replace a real layout.
    expect(screen.queryByRole('group', { name: names.client })).not.toBeInTheDocument()
    expect(button(text.actions.save)).toBeDisabled()
    expect(button(text.actions.reset)).toBeDisabled()

    load.mockRestore()
    await api.updateSettings({ pdfSections: { ...DEFAULT_PDF_SECTIONS, signatures: false } })
    fireEvent.click(button(text.actions.retry))
    await screen.findByRole('group', { name: names.client })
    expect(button(addLabel('signature'))).toBeInTheDocument()
  })

  it('only shows what prints today on a narrow screen', async () => {
    stubScreen(false)
    const { container } = render(<Harness />)
    expect(screen.getByText(text.narrow)).toBeInTheDocument()
    await screen.findByText(text.card.stateBuiltIn)
    expect(screen.queryByRole('group', { name: names.client })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text.actions.save })).not.toBeInTheDocument()
    // No layout stored: the built-in sheet, not the grid the editor would start from.
    expect(container.querySelector('.work-order-print-sheet-screen')).not.toBeNull()
    expect(container.querySelector('.work-order-print-grid')).toBeNull()
  })
})
