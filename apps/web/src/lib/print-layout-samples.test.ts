import { describe, expect, it } from 'vitest'
import {
  blankSampleOrder,
  builtInSampleOrder,
  pickSampleOrder,
  unprintedBlocks,
} from '@/lib/print-layout-samples'
import { defaultPrintLayout } from '@/lib/print-layout'
import { makeWorkOrder } from '@/test/work-order-factory'
import type { InvoiceLineItem } from '@/types/work-order'

const line = (id: string): InvoiceLineItem => ({
  id,
  kind: 'goods',
  description: `Stavka ${id}`,
  quantity: 1,
  unit: 'kom',
  unitPrice: 100,
})

const withLines = (id: string, count: number, description = 'Opis') =>
  makeWorkOrder({
    id,
    jobDescription: description,
    invoiceDraft: {
      status: 'none',
      invoiceNumber: null,
      paidAt: null,
      lineItems: Array.from({ length: count }, (_, i) => line(`${id}-${i}`)),
    },
  })

describe('sample orders for the layout editor', () => {
  it('has a filled built-in sample that exercises every block', () => {
    const sample = builtInSampleOrder()
    expect(sample.clientName).not.toBe('')
    expect(sample.jobDescription).not.toBe('')
    expect(sample.invoiceDraft.lineItems).toHaveLength(3)
    expect(sample.note).toBeTruthy()
    expect(sample.jobDetails?.finishingNote).toBeTruthy()
    expect(sample.shipping.shippingAddress).toBeTruthy()
    expect(sample.shipping.packages).toHaveLength(2)
    expect(sample.executedBy).toBeTruthy()
  })

  it('has a blank sample, the sheet as printed for filling in by pen', () => {
    const blank = blankSampleOrder()
    expect(blank.orderNumber).toBe('')
    expect(blank.clientName).toBe('')
    expect(blank.jobDescription).toBe('')
    expect(blank.invoiceDraft.lineItems).toHaveLength(0)
    expect(blank.note).toBeNull()
    expect(blank.shipping.packages).toHaveLength(0)
  })

  it('takes the newest live order as the typical one', () => {
    const cancelled = makeWorkOrder({ id: 'a', status: 'cancelled' })
    const newest = makeWorkOrder({ id: 'b' })
    const older = makeWorkOrder({ id: 'c' })
    expect(pickSampleOrder('typical', [cancelled, newest, older]).id).toBe('b')
    // Only cancelled orders is still better than an invented one.
    expect(pickSampleOrder('typical', [cancelled]).id).toBe('a')
  })

  it('takes the order with the most lines as the longest, then the longest description', () => {
    const orders = [
      withLines('short', 1),
      withLines('long', 6, 'Kratak opis'),
      withLines('longer-text', 6, 'Mnogo duži opis posla koji zauzima više mesta'),
    ]
    expect(pickSampleOrder('longest', orders).id).toBe('longer-text')
  })

  it('falls back to the built-in sample when the organization has no orders', () => {
    expect(pickSampleOrder('typical', []).id).toBe(builtInSampleOrder().id)
    expect(pickSampleOrder('longest', []).id).toBe(builtInSampleOrder().id)
    expect(pickSampleOrder('blank', [withLines('x', 2)]).id).toBe(blankSampleOrder().id)
  })

  it('names the switched-off blocks an order has data for', () => {
    const full = defaultPrintLayout()
    const sample = builtInSampleOrder()
    expect(unprintedBlocks(full, sample)).toEqual([])
    const without = (...ids: string[]) => ({
      ...full,
      blocks: full.blocks.filter((block) => !ids.includes(block.id)),
    })
    expect(unprintedBlocks(without('finishing', 'parcels', 'signature'), sample)).toEqual([
      'finishing',
      'parcels',
      'signature',
    ])
    // The sheet prints who did the job, not who issued the order.
    expect(
      unprintedBlocks(without('signature'), { ...sample, executedBy: null, issuedBy: 'admin' }),
    ).toEqual([])
    // Nothing to lose on an order that has none of it.
    expect(
      unprintedBlocks(
        without('finishing', 'parcels', 'signature', 'delivery', 'billing', 'shippingAddress', 'completionDate'),
        blankSampleOrder(),
      ),
    ).toEqual([])
  })
})
