import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Check, Loader2, Plus, Redo2, RotateCcw, Save, TriangleAlert, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import { UnsavedChangesDialog } from '@/components/UnsavedChangesDialog'
import {
  PrintLayoutCanvas,
  type BlockFinding,
} from '@/components/print-layout/PrintLayoutCanvas'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { useOrganization } from '@/hooks/useOrganization'
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard'
import { formatActionError } from '@/lib/errors'
import {
  addBlock,
  commitLayout,
  editorStartLayout,
  offBlocks,
  redoLayout,
  sameLayout,
  startHistory,
  undoLayout,
} from '@/lib/print-layout-editor'
import {
  pickSampleOrder,
  unprintedBlocks,
  type SampleKind,
} from '@/lib/print-layout-samples'
import { cn } from '@/lib/utils'
import type { PrintLayout, PrintLayoutBlockId } from '@/types/settings'
import type { Customer, Location, WorkOrder } from '@/types/work-order'

const SAMPLE_KINDS: SampleKind[] = ['typical', 'longest', 'blank']

const TOOL_BUTTON =
  'iris-focusable iris-press inline-flex items-center justify-center gap-1.5 border border-border bg-card px-3 py-2 text-[12px] font-medium text-foreground hover:bg-black/[0.03] disabled:opacity-40'

/**
 * Settings -> "Izgled naloga" (D-031): the admin arranges the printed work
 * order on the real sheet. Every change goes through the layout engine, so the
 * draft is always a layout the API accepts; nothing reaches the organization
 * until "Sačuvaj raspored".
 */
function PrintLayoutPage(): React.JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { printLayout, pdfSections, setPrintLayout, setPdfSections } = useOrganization()
  const wide = useMediaQuery('(min-width: 1024px)')

  // Opening the editor reads the settings afresh, and nothing can be changed
  // until they are here: a draft started from stale or never-loaded settings
  // would, once saved, replace a layout its author never saw.
  const [load, setLoad] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [loadAttempt, setLoadAttempt] = useState(0)
  useEffect(() => {
    let active = true
    window.api
      .getSettings()
      .then((settings) => {
        if (!active) return
        setPrintLayout(settings.printLayout ?? null)
        setPdfSections(settings.pdfSections)
        setLoad('ready')
      })
      .catch(() => {
        if (active) setLoad('failed')
      })
    return () => {
      active = false
    }
  }, [loadAttempt, setPdfSections, setPrintLayout])
  const ready = load === 'ready'

  const start = useMemo(
    () => editorStartLayout(printLayout, pdfSections),
    [printLayout, pdfSections],
  )
  const [history, setHistory] = useState(() => startHistory(start))
  // The draft follows the settings as they arrive (it cannot have been edited
  // before that); once edited it is left alone.
  const [seenStart, setSeenStart] = useState(start)
  if (seenStart !== start) {
    setSeenStart(start)
    if (history.past.length === 0 && history.future.length === 0) {
      setHistory(startHistory(start))
    }
  }

  const [selected, setSelected] = useState<PrintLayoutBlockId | null>(null)
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const [sampleKind, setSampleKind] = useState<SampleKind>('typical')
  const [orders, setOrders] = useState<WorkOrder[]>([])
  const [findings, setFindings] = useState<BlockFinding[]>([])

  const layout = history.present
  const dirty = !sameLayout(layout, start)
  const guard = useUnsavedChangesGuard(dirty)

  useEffect(() => {
    let active = true
    window.api
      .getWorkOrders({ limit: 50, view: 'summary' })
      .then((result) => {
        if (active) setOrders(result.items)
      })
      // Without the organization's orders the built-in sample does the job.
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  const order = useMemo(() => pickSampleOrder(sampleKind, orders), [sampleKind, orders])

  // The client block prints the address and PIB / MB from the registry, so the
  // sample needs them too, or the block would look emptier here than on paper.
  const [party, setParty] = useState<{
    customerId: string
    customer: Customer | null
    locations: Location[]
  } | null>(null)
  const customerId = order.customerId
  useEffect(() => {
    if (!customerId) return
    let active = true
    Promise.all([
      window.api.getCustomerById(customerId).catch(() => null),
      window.api.getLocations(customerId).catch(() => [] as Location[]),
    ]).then(([customer, locations]) => {
      if (active) setParty({ customerId, customer, locations })
    })
    return () => {
      active = false
    }
  }, [customerId])
  const sampleParty = party && party.customerId === customerId ? party : null
  const blockName = useCallback(
    (id: PrintLayoutBlockId) => t(`settings.printLayout.blocks.${id}`),
    [t],
  )

  /** Takes a change from the engine, or says why nothing happened. */
  const apply = useCallback(
    (next: PrintLayout | null, refusal: string = t('settings.printLayout.messages.noRoom')) => {
      if (!next || sameLayout(next, history.present)) {
        setMessage(refusal)
        return
      }
      setHistory((current) => commitLayout(current, next))
      setMessage('')
    },
    [history.present, t],
  )

  const undo = useCallback(() => {
    setHistory(undoLayout)
    setMessage('')
  }, [])
  const redo = useCallback(() => {
    setHistory(redoLayout)
    setMessage('')
  }, [])

  useEffect(() => {
    if (!wide) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return
      const target = event.target
      if (target instanceof HTMLInputElement && target.type === 'text') return
      if (target instanceof HTMLTextAreaElement) return
      const key = event.key.toLowerCase()
      if (key === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
      } else if (key === 'y') {
        event.preventDefault()
        redo()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [redo, undo, wide])

  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      const saved = await window.api.updateSettings({ printLayout: layout })
      setPrintLayout(saved.printLayout)
      setPdfSections(saved.pdfSections)
      setMessage('')
      toast.success(t('settings.printLayout.messages.saved'))
    } catch (cause) {
      toast.error(formatActionError(t('settings.printLayout.messages.saveErrorPrefix'), cause))
    } finally {
      setSaving(false)
    }
  }

  // "Podrazumevano" is the built-in sheet with every block on it: clearing the
  // layout alone would keep the sections the last layout had switched off.
  const builtInDefault =
    printLayout === null &&
    pdfSections.delivery &&
    pdfSections.billing &&
    pdfSections.shippingAddress &&
    pdfSections.signatures

  const reset = async (): Promise<void> => {
    setConfirmReset(false)
    setSaving(true)
    try {
      let sections = pdfSections
      if (!builtInDefault) {
        const saved = await window.api.updateSettings({
          printLayout: null,
          pdfSections: {
            ...pdfSections,
            delivery: true,
            billing: true,
            shippingAddress: true,
            signatures: true,
          },
        })
        setPrintLayout(saved.printLayout)
        setPdfSections(saved.pdfSections)
        sections = saved.pdfSections
        toast.success(t('settings.printLayout.messages.reset'))
      }
      setHistory(startHistory(editorStartLayout(null, sections)))
      setSelected(null)
      setMessage('')
    } catch (cause) {
      toast.error(formatActionError(t('settings.printLayout.messages.saveErrorPrefix'), cause))
    } finally {
      setSaving(false)
    }
  }

  const off = offBlocks(layout)
  // A block switched off from the keyboard takes the focus with it: hand it to
  // the button that brings the block back, unless the person is elsewhere.
  const offKey = off.join(',')
  const lastOff = useRef(offKey)
  useEffect(() => {
    const before = lastOff.current.split(',')
    lastOff.current = offKey
    const gone = offKey.split(',').find((id) => id !== '' && !before.includes(id))
    const active = document.activeElement
    if (!gone || (active && active !== document.body)) return
    document.querySelector<HTMLElement>(`[data-tray-add="${gone}"]`)?.focus()
  }, [offKey])
  const warnings = useMemo(() => {
    const onSheet = new Set(layout.blocks.map((block) => block.id))
    return [
      ...findings
        .filter((finding) => onSheet.has(finding.id))
        .map((finding) => ({
          key: `${finding.kind}-${finding.id}`,
          target: `[data-handle="${finding.id}"]`,
          text: t(`settings.printLayout.warnings.${finding.kind}`, { name: blockName(finding.id) }),
        })),
      ...unprintedBlocks(layout, order).map((id) => ({
        key: `hidden-${id}`,
        target: `[data-tray-add="${id}"]`,
        text: t('settings.printLayout.warnings.hidden', { name: blockName(id) }),
      })),
    ]
  }, [blockName, findings, layout, order, t])

  const header = (
    <div className="animate-iris-enter border-b border-border px-5 pt-7 pb-5 sm:px-8 lg:px-10">
      <button
        type="button"
        onClick={() => navigate('/settings')}
        className="iris-focusable iris-press mb-2 inline-flex items-center gap-1 bg-transparent text-[11px] text-[color:var(--iris-ink-soft)] hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        {t('settings.printLayout.page.back')}
      </button>
      <div className="text-[10px] uppercase tracking-[1.5px] text-[color:var(--iris-ink-mute)]">
        {t('settings.printLayout.page.eyebrow')}
      </div>
      <h1 className="mt-1 text-[30px] font-normal tracking-[-0.8px] text-foreground">
        {t('settings.printLayout.page.title')}
      </h1>
      <div className="mt-1 max-w-3xl text-[12px] text-[color:var(--iris-ink-soft)]">
        {t('settings.printLayout.page.subtitle')}
      </div>
    </div>
  )

  const state =
    load === 'failed' ? (
      <span role="alert" className="flex flex-wrap items-center gap-2 text-[12px] font-medium text-red-700 dark:text-red-400">
        {t('settings.printLayout.messages.loadError')}
        <button
          type="button"
          className={TOOL_BUTTON}
          onClick={() => {
            setLoad('loading')
            setLoadAttempt((attempt) => attempt + 1)
          }}
        >
          {t('settings.printLayout.actions.retry')}
        </button>
      </span>
    ) : (
      <span className="text-[12px] text-[color:var(--iris-ink-soft)]">
        {load === 'loading'
          ? t('settings.printLayout.messages.loading')
          : printLayout
            ? t('settings.printLayout.card.stateCustom')
            : t('settings.printLayout.card.stateBuiltIn')}
      </span>
    )

  if (!wide) {
    return (
      <div className="space-y-6">
        {header}
        <div className="space-y-4 px-5 pb-10 sm:px-8">
          <p className="border border-border bg-card px-4 py-3 text-[13px] text-foreground">
            {t('settings.printLayout.narrow')}
          </p>
          {state}
          {/* What prints today: the stored layout, or the built-in sheet. */}
          <PrintLayoutCanvas
            layout={printLayout}
            order={order}
            customer={sampleParty?.customer ?? null}
            locations={sampleParty?.locations ?? []}
            editable={false}
            selected={null}
            onSelect={() => {}}
            onChange={() => {}}
          />
        </div>
      </div>
    )
  }

  return (
    <>
      <div className="space-y-0">
        {header}

        <div className="sticky top-0 z-30 flex flex-wrap items-center gap-2 border-b border-border bg-background/95 px-5 py-3 backdrop-blur sm:px-8 lg:px-10">
          {state}
          <p
            role="status"
            aria-live="polite"
            className={cn(
              'min-w-0 flex-1 text-[12px] font-medium text-red-700 dark:text-red-400',
              message === '' && 'invisible',
            )}
          >
            {message}
          </p>
          <button
            type="button"
            className={TOOL_BUTTON}
            onClick={undo}
            disabled={history.past.length === 0 || saving}
          >
            <Undo2 className="h-3.5 w-3.5" />
            {t('settings.printLayout.actions.undo')}
          </button>
          <button
            type="button"
            className={TOOL_BUTTON}
            onClick={redo}
            disabled={history.future.length === 0 || saving}
          >
            <Redo2 className="h-3.5 w-3.5" />
            {t('settings.printLayout.actions.redo')}
          </button>
          <button
            type="button"
            className={TOOL_BUTTON}
            onClick={() => setConfirmReset(true)}
            disabled={!ready || saving || (builtInDefault && !dirty)}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {t('settings.printLayout.actions.reset')}
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={!ready || saving || !dirty}
            className="iris-focusable iris-press inline-flex items-center justify-center gap-2 bg-foreground px-4 py-2 text-[12px] font-medium text-background hover:bg-foreground/90 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            {t('settings.printLayout.actions.save')}
          </button>
        </div>

        <div className="grid gap-6 px-5 pt-6 pb-10 sm:px-8 lg:grid-cols-[260px_minmax(0,1fr)] lg:px-10">
          <aside className="space-y-5 lg:sticky lg:top-20 lg:self-start">
            <section className="border border-border bg-card">
              <h2 className="border-b border-border px-4 py-3 text-[12px] font-medium text-foreground">
                {t('settings.printLayout.tray.title')}
              </h2>
              {off.length === 0 ? (
                <p className="px-4 py-3 text-[12px] text-[color:var(--iris-ink-soft)]">
                  {t('settings.printLayout.tray.empty')}
                </p>
              ) : (
                <>
                  <ul className="divide-y divide-border">
                    {off.map((id) => (
                      <li key={id} className="flex items-center justify-between gap-2 px-4 py-2">
                        <span className="text-[13px] text-foreground">{blockName(id)}</span>
                        <button
                          type="button"
                          aria-label={t('settings.printLayout.tray.add', { name: blockName(id) })}
                          title={t('settings.printLayout.tray.add', { name: blockName(id) })}
                          disabled={!ready}
                          data-tray-add={id}
                          className="iris-focusable iris-press inline-flex h-7 w-7 items-center justify-center border border-border bg-background text-foreground hover:bg-foreground hover:text-background disabled:opacity-40"
                          onClick={() => {
                            const next = addBlock(layout, id)
                            apply(
                              next,
                              t('settings.printLayout.messages.noRoomToAdd', { name: blockName(id) }),
                            )
                            if (next) setSelected(id)
                          }}
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                  <p className="border-t border-border px-4 py-2 text-[11px] text-[color:var(--iris-ink-soft)]">
                    {t('settings.printLayout.tray.hint')}
                  </p>
                </>
              )}
            </section>

            <section className="border border-border bg-card">
              <h2 className="border-b border-border px-4 py-3 text-[12px] font-medium text-foreground">
                {t('settings.printLayout.sample.title')}
              </h2>
              <div
                role="radiogroup"
                aria-label={t('settings.printLayout.sample.title')}
                className="flex flex-col gap-1 px-4 py-3"
              >
                {SAMPLE_KINDS.map((kind) => (
                  <label key={kind} className="flex cursor-pointer items-center gap-2 text-[13px] text-foreground">
                    <input
                      type="radio"
                      name="print-layout-sample"
                      className="accent-[color:var(--iris-accent)]"
                      checked={sampleKind === kind}
                      onChange={() => setSampleKind(kind)}
                    />
                    {t(`settings.printLayout.sample.${kind}`)}
                  </label>
                ))}
              </div>
              <p className="border-t border-border px-4 py-2 text-[11px] text-[color:var(--iris-ink-soft)]">
                {t('settings.printLayout.sample.hint')}
              </p>
            </section>

            <section className="border border-border bg-card">
              <h2 className="border-b border-border px-4 py-3 text-[12px] font-medium text-foreground">
                {t('settings.printLayout.warnings.title')}
              </h2>
              {warnings.length === 0 ? (
                <p className="flex items-center gap-2 px-4 py-3 text-[12px] text-foreground">
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  {t('settings.printLayout.warnings.none')}
                </p>
              ) : (
                <ul className="space-y-2 px-4 py-3">
                  {warnings.map((warning) => (
                    <li key={warning.key} className="flex gap-2 text-[12px] text-foreground">
                      <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                      <button
                        type="button"
                        className="iris-focusable text-left hover:underline"
                        onClick={() => {
                          const target = document.querySelector<HTMLElement>(warning.target)
                          target?.scrollIntoView?.({ block: 'nearest' })
                          target?.focus()
                        }}
                      >
                        {warning.text}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="border-t border-border px-4 py-2 text-[11px] text-[color:var(--iris-ink-soft)]">
                {t('settings.printLayout.warnings.footnote')}
              </p>
            </section>

            <p className="text-[11px] text-[color:var(--iris-ink-soft)]">
              {t('settings.printLayout.keyboard')}
            </p>
          </aside>

          <PrintLayoutCanvas
            layout={layout}
            order={order}
            customer={sampleParty?.customer ?? null}
            locations={sampleParty?.locations ?? []}
            editable={ready}
            selected={selected}
            onSelect={setSelected}
            onChange={apply}
            onMeasure={setFindings}
          />
        </div>
      </div>

      <AlertDialog open={confirmReset} onOpenChange={setConfirmReset}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('settings.printLayout.resetDialog.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('settings.printLayout.resetDialog.description')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void reset()}>
              {t('settings.printLayout.resetDialog.confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <UnsavedChangesDialog {...guard} />
    </>
  )
}

export default PrintLayoutPage
