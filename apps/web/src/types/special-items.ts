import type {
  BillingDocumentType,
  InvoiceLineItem,
  InvoiceLineItemKind,
  WorkOrderStatus,
} from './work-order'

/**
 * Special (ad-hoc) work-order lines that share a kind and a name. Derived from
 * the orders by the API, never stored. Mirrors SpecialItem in openapi.yaml.
 */
export interface SpecialItem {
  name: string
  kind: InvoiceLineItemKind
  unit: InvoiceLineItem['unit']
  lastUnitPrice: number
  lastUsedOn: string
  /** Orders with the item, cancelled ones included. */
  orderCount: number
  /** Without cancelled orders. */
  revenue: number
  /** Admin-only (null otherwise); also null while no line has a cost. */
  lastUnitCost: number | null
  /** Admin-only (null otherwise): over lines with a known cost. */
  profit: number | null
  /** Admin-only (null otherwise). */
  uncostedLines: number | null
}

export interface SpecialItemUse {
  workOrderId: string
  orderNumber: string
  clientName: string
  status: WorkOrderStatus
  issueDate: string
  billingDocumentType: BillingDocumentType | null
  lineId: string
  quantity: number
  unit: InvoiceLineItem['unit']
  unitPrice: number
  /** Admin-only; null also means the cost is not entered yet. */
  unitCost: number | null
}

export interface SpecialItemQuery {
  kind?: InvoiceLineItemKind
  q?: string
  limit?: number
  offset?: number
}

export interface SpecialItemListResult {
  items: SpecialItem[]
  total: number
}

export interface SpecialItemDetail {
  item: SpecialItem
  uses: SpecialItemUse[]
}
