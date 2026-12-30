// Catalog of admin-managed articles and services. Mirrors the CatalogItem
// schema in iris-api/openapi.yaml — a contract-sync point with the Go domain.

import type { BillingDocumentType, InvoiceLineItem, WorkOrderStatus } from './work-order'

export type CatalogItemKind = 'service' | 'article'

export interface CatalogItem {
  id: string
  code: string
  name: string
  kind: CatalogItemKind
  unit: string
  /**
   * Cost figure: purchase price (nabavna cena) for articles, cost of labor
   * (cena rada) for services. Admin-only — the API returns null for non-admin
   * users, so operators never see cost or margin data.
   */
  purchasePrice: number | null
  /** Sale price charged to the customer (prodajna cena). */
  salePrice: number | null
  barcode: string | null
  taxGroup: string | null
  description: string | null
  isActive: boolean
  /**
   * Came from a line typed onto an order by hand (posebna usluga / poseban
   * artikal). Its cost is entered per order.
   */
  isSpecial?: boolean
  /** Read-only on-hand stock (articles only; null for services). */
  stockOnHand?: number | null
  /** Low-stock threshold (articles only; null = none). Editable by admins. */
  minStock?: number | null
  createdAt?: string
  updatedAt?: string
}

export interface CatalogItemInput {
  code: string
  name: string
  kind: CatalogItemKind
  unit: string
  purchasePrice: number | null
  salePrice: number | null
  barcode: string | null
  taxGroup: string | null
  description: string | null
  isActive: boolean
  /** Admin only; omitted keeps the stored flag. */
  isSpecial?: boolean
  /** Low-stock threshold, >= 0 or null; articles only (admin). */
  minStock?: number | null
  /**
   * Date (YYYY-MM-DD) a changed price takes effect. Optional (defaults to today);
   * must be today or later. A future date schedules the new price without moving
   * the item's displayed current price until that date arrives.
   */
  effectiveFrom?: string | null
}

/**
 * One effective-dated record in a catalog item's price history. Mirrors
 * CatalogItemCost in iris-api/openapi.yaml. A null effectiveTo marks the
 * currently-effective (or scheduled future) record.
 */
export interface CatalogItemCost {
  id: string
  catalogItemId: string
  purchasePrice: number | null
  salePrice: number | null
  effectiveFrom: string
  effectiveTo: string | null
  createdAt: string
}

export interface CatalogItemQuery {
  kind?: CatalogItemKind
  q?: string
  active?: boolean
  /** Only special items (true) or only regular ones (false). */
  special?: boolean
  limit?: number
  offset?: number
  /** Batch lookup by id (max 200 per request; other tenants' ids are never returned). */
  ids?: string[]
}

export interface CatalogItemListResult {
  items: CatalogItem[]
  total: number
}

/** One work-order line of a catalog item. */
export interface CatalogItemUse {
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

/**
 * The work-order lines linked to a catalog item, summed up on read. Mirrors
 * CatalogItemUsage in iris-api/openapi.yaml.
 */
export interface CatalogItemUsage {
  /** Orders with the item, cancelled ones included. */
  orderCount: number
  lastUnitPrice: number | null
  lastUsedOn: string | null
  /** Without cancelled orders. */
  revenue: number
  /** Admin-only (null otherwise); also null while no line has a cost. */
  lastUnitCost: number | null
  /** Admin-only (null otherwise): over lines with a known cost. */
  profit: number | null
  /** Admin-only (null otherwise). */
  uncostedLines: number | null
  /** Newest order first. */
  uses: CatalogItemUse[]
}

/**
 * Which price a catalog item must be missing to be swept by the admin cleanup:
 * `purchase` (no input price, whatever the sale price), `sale` (no output price,
 * whatever the purchase price), or `both` (neither price set — the narrowest).
 */
export type CatalogCleanupMissing = 'purchase' | 'sale' | 'both'

/** Scope of an admin catalog cleanup: which kinds, and which price is missing. */
export interface CatalogCleanupFilter {
  kinds: CatalogItemKind[]
  missing: CatalogCleanupMissing
}
