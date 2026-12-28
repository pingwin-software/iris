import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { WorkOrderPrintSheet } from '@/components/WorkOrders/WorkOrderPrintSheet'
import {
  PRINT_LAYOUT_COLUMNS,
  PRINT_LAYOUT_ROWS,
  PRINT_LAYOUT_SPECS,
  printBlockStyle,
  printLayoutSpec,
} from '@/lib/print-layout'
import {
  moveBlock,
  removeBlock,
  resizeBlock,
  type GridRect,
} from '@/lib/print-layout-editor'
import { cn } from '@/lib/utils'
import type { PrintLayout, PrintLayoutBlock, PrintLayoutBlockId } from '@/types/settings'
import type { Customer, Location, WorkOrder } from '@/types/work-order'
import { GRIPS, cellDelta, resizedRect, type Grip } from './print-layout-pointer'

/** What the sample order does to a block on the sheet as it is drawn now. */
export interface BlockFinding {
  id: PrintLayoutBlockId
  /** `shrunk`: the text had to get hard-to-read small. `overflow`: it is cut. */
  kind: 'shrunk' | 'overflow'
}

// A4 minus the print margins (194 x 275 mm) at 96 dpi, used until the real
// sheet has been measured (and in tests, where nothing has a size).
const SHEET_WIDTH = 733
const SHEET_HEIGHT = 1039
const MIN_SCALE = 0.7
// Text shrinks to fit its block by design; it is worth a word only once it gets
// within a pixel of the smallest size the sheet prints (9 px).
const SMALL_TEXT_PX = 10

interface Drag {
  id: PrintLayoutBlockId
  grip: Grip | null
  pointerId: number
  startX: number
  startY: number
  start: GridRect
  cellWidth: number
  cellHeight: number
}

/** Where the pointer wants the block, when the engine has no room for it. */
interface Refused {
  rect: GridRect
}

const GRIP_CLASS: Record<Grip, string> = {
  n: 'left-3 right-3 -top-1 h-2 cursor-ns-resize',
  s: 'left-3 right-3 -bottom-1 h-2 cursor-ns-resize',
  e: 'top-3 bottom-3 -right-1 w-2 cursor-ew-resize',
  w: 'top-3 bottom-3 -left-1 w-2 cursor-ew-resize',
  ne: '-right-1 -top-1 h-3 w-3 cursor-nesw-resize',
  nw: '-left-1 -top-1 h-3 w-3 cursor-nwse-resize',
  se: '-bottom-1 -right-1 h-3 w-3 cursor-nwse-resize',
  sw: '-bottom-1 -left-1 h-3 w-3 cursor-nesw-resize',
}

function clampRect(rect: GridRect): GridRect {
  const w = Math.min(rect.w, PRINT_LAYOUT_COLUMNS)
  const h = Math.min(rect.h, PRINT_LAYOUT_ROWS)
  return {
    x: Math.min(Math.max(rect.x, 0), PRINT_LAYOUT_COLUMNS - w),
    y: Math.min(Math.max(rect.y, 0), PRINT_LAYOUT_ROWS - h),
    w,
    h,
  }
}

/**
 * The real print sheet, scaled to the free width and filled with a sample
 * order, under a transparent layer of handles on the same grid (D-031). Every
 * change is computed by the layout engine, so the canvas can only ever ask for
 * a valid layout; `onChange(null)` reports a change there was no room for.
 */
export function PrintLayoutCanvas({
  layout,
  order,
  customer = null,
  locations = [],
  editable,
  selected,
  onSelect,
  onChange,
  onMeasure,
}: {
  /** `null` shows the built-in sheet (read-only views of an organization without a layout). */
  layout: PrintLayout | null
  order: WorkOrder
  /** The registry client and its locations, for the client block. */
  customer?: Customer | null
  locations?: Location[]
  /** Without it the sheet is only shown (narrow screens). */
  editable: boolean
  selected: PrintLayoutBlockId | null
  onSelect: (id: PrintLayoutBlockId | null) => void
  onChange: (next: PrintLayout | null) => void
  onMeasure?: (findings: BlockFinding[]) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const frameRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const overlayRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<Drag | null>(null)
  const reportedRef = useRef('')
  const [scale, setScale] = useState(1)
  const [sheet, setSheet] = useState({ width: SHEET_WIDTH, height: SHEET_HEIGHT })
  const [gridBox, setGridBox] = useState({ left: 0, top: 0, width: 0, height: 0 })
  // While dragging: the layout the engine proposes, or the refused target.
  const [preview, setPreview] = useState<PrintLayout | null>(null)
  const [refused, setRefused] = useState<Refused | null>(null)
  const [dragging, setDragging] = useState<PrintLayoutBlockId | null>(null)

  const shown = preview ?? layout
  // Handles keep one order whatever the layout's: a handle whose DOM node moved
  // mid-drag would lose the pointer it captured.
  const handles = shown
    ? PRINT_LAYOUT_SPECS.flatMap((spec) => shown.blocks.filter((block) => block.id === spec.id))
    : []

  // Fit the sheet to the free width (and roughly to the window height, so most
  // drags need no scrolling), never below a still-readable scale.
  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    const update = (): void => {
      const byWidth = frame.clientWidth > 0 ? frame.clientWidth / sheet.width : 1
      const byHeight = window.innerHeight > 0 ? (window.innerHeight - 150) / sheet.height : 1
      setScale(Math.min(1, Math.max(MIN_SCALE, Math.min(byWidth, byHeight))))
    }
    update()
    window.addEventListener('resize', update)
    if (typeof ResizeObserver === 'undefined') {
      return () => window.removeEventListener('resize', update)
    }
    const observer = new ResizeObserver(update)
    observer.observe(frame)
    return () => {
      window.removeEventListener('resize', update)
      observer.disconnect()
    }
  }, [sheet.width, sheet.height])

  // After every render (the sheet has fitted its text by now, child effects run
  // first): line the handles up with the sheet's grid and report what the
  // sample order did to each block. It has no dependency list on purpose (the
  // DOM it reads changes with any render); every set below is guarded by a
  // comparison, so it settles after one extra pass.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const sheetElement = stage.querySelector<HTMLElement>('.work-order-print-sheet')
    const grid = stage.querySelector<HTMLElement>('.work-order-print-grid')
    if (sheetElement && sheetElement.offsetWidth > 0) {
      const next = { width: sheetElement.offsetWidth, height: sheetElement.offsetHeight }
      if (next.width !== sheet.width || next.height !== sheet.height) setSheet(next)
    }
    if (grid) {
      const next = {
        left: grid.offsetLeft,
        top: grid.offsetTop,
        width: grid.offsetWidth,
        height: grid.offsetHeight,
      }
      if (
        next.left !== gridBox.left ||
        next.top !== gridBox.top ||
        next.width !== gridBox.width ||
        next.height !== gridBox.height
      ) {
        setGridBox(next)
      }
    }
    if (!onMeasure || dragRef.current) return
    const findings: BlockFinding[] = []
    stage.querySelectorAll<HTMLElement>('.work-order-print-block[data-block]').forEach((block) => {
      const id = block.dataset.block as PrintLayoutBlockId
      const fitted = block.querySelector<HTMLElement>('[data-print-fit]')
      if (block.scrollHeight > block.clientHeight + 1 || block.scrollWidth > block.clientWidth + 1) {
        findings.push({ id, kind: 'overflow' })
      } else if (fitted && parseFloat(fitted.style.fontSize) < SMALL_TEXT_PX) {
        findings.push({ id, kind: 'shrunk' })
      }
    })
    const serialized = JSON.stringify(findings)
    if (serialized !== reportedRef.current) {
      reportedRef.current = serialized
      onMeasure(findings)
    }
  })

  const endDrag = (): void => {
    dragRef.current = null
    setDragging(null)
    setPreview(null)
    setRefused(null)
  }

  const startDrag = (
    event: React.PointerEvent<HTMLElement>,
    block: PrintLayoutBlock,
    grip: Grip | null,
  ): void => {
    if (event.button !== 0) return
    event.stopPropagation()
    const overlay = overlayRef.current
    if (!overlay) return
    const box = overlay.getBoundingClientRect()
    dragRef.current = {
      id: block.id,
      grip,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      start: { x: block.x, y: block.y, w: block.w, h: block.h },
      cellWidth: box.width / PRINT_LAYOUT_COLUMNS,
      cellHeight: box.height / PRINT_LAYOUT_ROWS,
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    setDragging(block.id)
    onSelect(block.id)
  }

  const moveDrag = (event: React.PointerEvent<HTMLElement>): void => {
    const drag = dragRef.current
    if (!layout || !drag || drag.pointerId !== event.pointerId) return
    // A move with no button down means the release was missed: nothing the
    // pointer does from here on is a drag.
    if (event.buttons === 0) {
      endDrag()
      return
    }
    const dx = cellDelta(event.clientX - drag.startX, drag.cellWidth)
    const dy = cellDelta(event.clientY - drag.startY, drag.cellHeight)
    if (dx === 0 && dy === 0) {
      setPreview(null)
      setRefused(null)
      return
    }
    const spec = printLayoutSpec(drag.id)
    const wanted =
      drag.grip && spec
        ? resizedRect(drag.start, drag.grip, dx, dy, { w: spec.minW, h: spec.minH })
        : { ...drag.start, x: drag.start.x + dx, y: drag.start.y + dy }
    const next = drag.grip
      ? resizeBlock(layout, drag.id, wanted)
      : moveBlock(layout, drag.id, wanted.x, wanted.y)
    setPreview(next)
    setRefused(next ? null : { rect: clampRect(wanted) })
  }

  const finishDrag = (event: React.PointerEvent<HTMLElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const result = preview
    const wasRefused = refused !== null
    endDrag()
    if (result) onChange(result)
    else if (wasRefused) onChange(null)
  }

  // The browser took the pointer away without a release (the handle left the
  // page, another capture): the drag is over and nothing is applied.
  const loseDrag = (event: React.PointerEvent<HTMLElement>): void => {
    if (dragRef.current?.pointerId === event.pointerId) endDrag()
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>, block: PrintLayoutBlock): void => {
    if (!layout || event.target !== event.currentTarget) return
    if (event.key === 'Delete' || event.key === 'Backspace') {
      const next = removeBlock(layout, block.id)
      if (next) {
        event.preventDefault()
        onChange(next)
      }
      return
    }
    const step: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    }
    const delta = step[event.key]
    if (!delta || event.ctrlKey || event.metaKey || event.altKey) return
    event.preventDefault()
    const [dx, dy] = delta
    onChange(
      event.shiftKey
        ? resizeBlock(layout, block.id, { ...block, w: block.w + dx, h: block.h + dy })
        : moveBlock(layout, block.id, block.x + dx, block.y + dy, { stepPast: true }),
    )
  }

  return (
    <div ref={frameRef} className="w-full">
      <div
        className="relative mx-auto overflow-hidden border border-border bg-white shadow-sm"
        style={{ width: sheet.width * scale, height: sheet.height * scale }}
      >
        <div
          ref={stageRef}
          aria-label={t('settings.printLayout.page.sheetLabel')}
          role="region"
          className="relative select-none"
          style={{
            width: sheet.width,
            height: sheet.height,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
          }}
          onPointerDown={() => onSelect(null)}
        >
          <WorkOrderPrintSheet
            order={order}
            customer={customer}
            locations={locations}
            layout={shown}
            screen
          />
          {editable && layout && (
            <div
              ref={overlayRef}
              className="absolute box-border grid"
              style={{
                left: gridBox.left,
                top: gridBox.top,
                width: gridBox.width,
                height: gridBox.height,
                // The sheet's grid keeps this padding for its shared borders.
                padding: '0 1px 1px 0',
                gridTemplateColumns: `repeat(${PRINT_LAYOUT_COLUMNS}, minmax(0, 1fr))`,
                gridTemplateRows: `repeat(${PRINT_LAYOUT_ROWS}, minmax(0, 1fr))`,
              }}
            >
              {handles.map((block) => {
                const name = t(`settings.printLayout.blocks.${block.id}`)
                const required = printLayoutSpec(block.id)?.required ?? true
                const active = selected === block.id || dragging === block.id
                return (
                  <div
                    key={block.id}
                    role="group"
                    aria-label={name}
                    tabIndex={0}
                    data-handle={block.id}
                    style={printBlockStyle(block)}
                    className={cn(
                      'group/handle relative touch-none outline-none transition-colors',
                      dragging === block.id ? 'cursor-grabbing' : 'cursor-grab',
                      active
                        ? 'z-10 bg-sky-500/10 ring-2 ring-sky-600 ring-inset'
                        : // A faint outline at rest shows what can be picked up.
                          'ring-1 ring-sky-500/25 ring-inset hover:bg-sky-500/5 hover:ring-sky-500 focus-visible:ring-2 focus-visible:ring-sky-600',
                    )}
                    onPointerDown={(event) => startDrag(event, block, null)}
                    onPointerMove={moveDrag}
                    onPointerUp={finishDrag}
                    onPointerCancel={endDrag}
                    onLostPointerCapture={loseDrag}
                    onFocus={() => onSelect(block.id)}
                    onKeyDown={(event) => onKeyDown(event, block)}
                  >
                    <span
                      className={cn(
                        'pointer-events-none absolute left-1 top-1 max-w-[calc(100%-2rem)] truncate bg-sky-700 px-1.5 py-0.5 text-[11px] font-medium leading-none text-white',
                        active ? 'opacity-100' : 'opacity-0 group-hover/handle:opacity-100',
                      )}
                    >
                      {name}
                    </span>
                    {!required && (
                      <button
                        type="button"
                        aria-label={t('settings.printLayout.tray.remove', { name })}
                        title={t('settings.printLayout.tray.remove', { name })}
                        className={cn(
                          'absolute right-1 top-1 inline-flex h-5 w-5 items-center justify-center bg-white text-neutral-700 shadow ring-1 ring-neutral-400 hover:bg-red-600 hover:text-white focus-visible:opacity-100',
                          active ? 'opacity-100' : 'opacity-0 group-hover/handle:opacity-100',
                        )}
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation()
                          onChange(removeBlock(layout, block.id))
                        }}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {GRIPS.map((grip) => (
                      <span
                        key={grip}
                        data-grip={grip}
                        aria-hidden="true"
                        className={cn(
                          'absolute',
                          GRIP_CLASS[grip],
                          // Neighbors share their edges: the edge grabbed is
                          // the one of the block the pointer is in, or of the
                          // selected block.
                          active
                            ? 'pointer-events-auto'
                            : 'pointer-events-none group-hover/handle:pointer-events-auto',
                          grip.length === 2 &&
                            (active
                              ? 'border border-white bg-sky-600'
                              : 'border border-white bg-sky-500 opacity-0 group-hover/handle:opacity-100'),
                        )}
                        onPointerDown={(event) => startDrag(event, block, grip)}
                        onPointerMove={moveDrag}
                        onPointerUp={finishDrag}
                        onPointerCancel={endDrag}
                        onLostPointerCapture={loseDrag}
                      />
                    ))}
                  </div>
                )
              })}
              {refused && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none z-20 border-2 border-dashed border-red-600 bg-red-500/15"
                  style={printBlockStyle({ id: 'client', ...refused.rect })}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
