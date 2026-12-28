/**
 * The orders the print layout editor fills the sheet with (D-031): the
 * organization's own where it has some, so the admin judges the layout on real
 * work, and a built-in one where it has none.
 */
import type { PrintLayout, PrintLayoutBlockId } from '@/types/settings'
import type { WorkOrder } from '@/types/work-order'

export type SampleKind = 'typical' | 'longest' | 'blank'

/** An order with nothing on it: the sheet as printed for filling in by pen. */
export function blankSampleOrder(): WorkOrder {
  return {
    id: 'print-layout-sample-blank',
    orderNumber: '',
    customerId: null,
    locationId: null,
    clientName: '',
    contactPerson: null,
    jobDescription: '',
    jobDetails: null,
    billingDocumentType: null,
    billingDocumentNumber: null,
    shipping: {
      deliveryMethod: null,
      drivesOut: false,
      postagePaymentType: null,
      waitForPayment: false,
      hasPackaging: false,
      hasLabeling: false,
      isFragile: false,
      requiresSignature: false,
      hasInsurance: false,
      shippingAddress: null,
      packages: [],
      estimatedPostage: null,
    },
    issuedBy: '',
    executedBy: null,
    assignment: { assignedTo: null, priority: 'normal' },
    issueDate: '',
    proformaDueDate: null,
    dueDate: null,
    isCompleted: false,
    isPaid: false,
    status: 'new',
    price: null,
    note: null,
    createdAt: '',
    updatedAt: '',
    completionDate: null,
    statusHistory: [],
    internalNotes: [],
    customerNotes: [],
    events: [],
    attachments: [],
    materialUsage: [],
    timeEntries: [],
    invoiceDraft: { status: 'none', invoiceNumber: null, lineItems: [], paidAt: null },
    communication: {
      publicToken: '',
      notificationEmail: null,
      emailNotificationsEnabled: false,
      signedBy: null,
      signedAt: null,
    },
  }
}

/**
 * A filled order for an organization that has none yet. The text is sample
 * content shown to the admin, hence Serbian; it has something for every block.
 */
export function builtInSampleOrder(): WorkOrder {
  return {
    ...blankSampleOrder(),
    id: 'print-layout-sample',
    orderNumber: 'RN-0001',
    clientName: 'Primer d.o.o.',
    contactPerson: 'Petar Petrović 064/123-4567',
    jobDescription: 'Izrada reklamne table 100×70 cm\nMontaža na fasadu, **hitno**',
    jobDetails: {
      productCode: null,
      paperWeightGsm: null,
      dimensions: null,
      quantity: null,
      finishingNote: 'Bušenje rupa za montažu, zaštitna folija',
    },
    billingDocumentType: 'invoice',
    shipping: {
      ...blankSampleOrder().shipping,
      deliveryMethod: 'postExpress',
      postagePaymentType: 'cod',
      shippingAddress: 'Glavna 12, Novi Sad',
      packages: [{ weightKg: 6.5 }, { weightKg: 4 }],
      estimatedPostage: 650,
    },
    issuedBy: 'Ana',
    executedBy: 'Marko',
    issueDate: '2026-01-12',
    dueDate: '2026-01-19',
    price: 18500,
    note: 'Zvati pre isporuke.',
    invoiceDraft: {
      status: 'none',
      invoiceNumber: null,
      paidAt: null,
      lineItems: [
        { id: 'sample-1', kind: 'goods', description: 'Reklamna tabla 100×70', quantity: 2, unit: 'kom', unitPrice: 6500 },
        { id: 'sample-2', kind: 'goods', description: 'Nosač za fasadu', quantity: 4, unit: 'kom', unitPrice: 500 },
        { id: 'sample-3', kind: 'service', description: 'Montaža', quantity: 1, unit: 'kom', unitPrice: 3500 },
      ],
    },
  }
}

/**
 * Picks the order to preview with. `orders` is the organization's recent
 * orders, newest first as the list returns them.
 */
export function pickSampleOrder(kind: SampleKind, orders: WorkOrder[]): WorkOrder {
  if (kind === 'blank') return blankSampleOrder()
  if (orders.length === 0) return builtInSampleOrder()
  if (kind === 'typical') {
    return orders.find((order) => order.status !== 'cancelled') ?? orders[0]
  }
  return orders.reduce((longest, order) => {
    const lines = order.invoiceDraft.lineItems.length - longest.invoiceDraft.lineItems.length
    if (lines !== 0) return lines > 0 ? order : longest
    return order.jobDescription.length > longest.jobDescription.length ? order : longest
  })
}

/**
 * The switched-off blocks whose data this order has: what the layout would
 * silently leave off the printout. Required blocks are always on the sheet.
 */
export function unprintedBlocks(layout: PrintLayout, order: WorkOrder): PrintLayoutBlockId[] {
  const shipping = order.shipping
  const has: Partial<Record<PrintLayoutBlockId, boolean>> = {
    completionDate: Boolean(order.dueDate ?? order.completionDate),
    billing: Boolean(order.billingDocumentType) || order.isPaid,
    finishing: Boolean(order.jobDetails?.finishingNote?.trim()),
    parcels: shipping.packages.length > 0 || shipping.estimatedPostage != null,
    delivery:
      Boolean(shipping.deliveryMethod) ||
      Boolean(shipping.postagePaymentType) ||
      shipping.drivesOut ||
      shipping.waitForPayment,
    shippingAddress: Boolean(shipping.shippingAddress?.trim()),
    // The sheet prints only who did the job; who issued the order is not on it.
    signature: Boolean(order.executedBy?.trim()),
  }
  const onSheet = new Set(layout.blocks.map((block) => block.id))
  return (Object.keys(has) as PrintLayoutBlockId[]).filter((id) => has[id] && !onSheet.has(id))
}
