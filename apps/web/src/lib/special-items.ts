import { stripRichText } from '@/lib/rich-text'
import { catalogKindFor, findCatalogItemByName } from '@/lib/work-orders/catalog-price-sync'
import type { CatalogItem, CatalogItemInput } from '@/types/catalog'
import type { SpecialItemDetail } from '@/types/special-items'
import type { InvoiceLineItem, InvoiceLineItemKind, WorkOrder } from '@/types/work-order'

/** The item's name as shown: no bold markers, single spaces. */
export function specialItemName(description: string | null | undefined): string {
  return stripRichText(description).trim().replace(/\s+/g, ' ')
}

/** The form names are compared in. Twin of NameKey in iris-api/internal/specialitems. */
export function specialItemKey(description: string | null | undefined): string {
  return specialItemName(description).toLowerCase()
}

/** The page of a special item, or null for a line without a name. */
export function specialItemPath(
  kind: InvoiceLineItemKind,
  description: string | null | undefined,
): string | null {
  const name = specialItemName(description)
  if (!name) return null
  return `/catalog/special?${new URLSearchParams({ kind, name }).toString()}`
}

/**
 * Every special item of the orders with its uses, for fixture mode. Orders come
 * newest first. Twin of Group in iris-api/internal/specialitems.
 */
export function groupSpecialItems(orders: WorkOrder[]): SpecialItemDetail[] {
  const groups = new Map<string, SpecialItemDetail>()
  for (const order of orders) {
    const seen = new Set<string>()
    for (const line of order.invoiceDraft.lineItems) {
      const name = specialItemName(line.description)
      if (line.catalogItemId || !name) continue
      const key = `${line.kind}:${name.toLowerCase()}`
      let group = groups.get(key)
      if (!group) {
        group = {
          item: {
            name,
            kind: line.kind,
            unit: line.unit,
            lastUnitPrice: line.unitPrice,
            lastUsedOn: order.issueDate,
            orderCount: 0,
            revenue: 0,
            lastUnitCost: null,
            profit: 0,
            uncostedLines: 0,
          },
          uses: [],
        }
        groups.set(key, group)
      }
      const { item } = group
      const unitCost = line.unitCost ?? null
      group.uses.push({
        workOrderId: order.id,
        orderNumber: order.orderNumber,
        clientName: order.clientName,
        status: order.status,
        issueDate: order.issueDate,
        billingDocumentType: order.billingDocumentType,
        lineId: line.id,
        quantity: line.quantity,
        unit: line.unit,
        unitPrice: line.unitPrice,
        unitCost,
      })
      if (!seen.has(key)) {
        seen.add(key)
        item.orderCount += 1
      }
      if (unitCost === null) item.uncostedLines = (item.uncostedLines ?? 0) + 1
      else item.lastUnitCost ??= unitCost
      if (order.status === 'cancelled') continue
      item.revenue += line.unitPrice * line.quantity
      if (unitCost !== null) {
        item.profit = (item.profit ?? 0) + (line.unitPrice - unitCost) * line.quantity
      }
    }
  }
  return [...groups.values()]
}

/** The order's lines with every use of the special item linked to the catalog, or null if none is left. */
function linkLines(
  order: WorkOrder,
  kind: InvoiceLineItemKind,
  key: string,
  catalogItemId: string,
): InvoiceLineItem[] | null {
  let changed = false
  const lineItems = order.invoiceDraft.lineItems.map((line) => {
    if (line.catalogItemId || line.kind !== kind || specialItemKey(line.description) !== key) return line
    changed = true
    return { ...line, catalogItemId }
  })
  return changed ? lineItems : null
}

export interface MoveToCatalogResult {
  item: CatalogItem
  /** Order numbers that could not be linked; running the move again retries them. */
  failed: string[]
}

/**
 * Moves a special item into the catalog: creates the catalog item, or reuses the
 * one of the same name and kind as it is, then links the lines on existing
 * orders to it. The prices on those orders stay what they were.
 */
export async function moveSpecialItemToCatalog(
  detail: SpecialItemDetail,
  input: Pick<CatalogItemInput, 'name' | 'unit' | 'salePrice' | 'purchasePrice' | 'taxGroup'>,
): Promise<MoveToCatalogResult> {
  const kind = catalogKindFor(detail.item.kind)
  const item =
    (await findCatalogItemByName(input.name, kind)) ??
    (await window.api.createCatalogItem({
      code: '',
      kind,
      barcode: null,
      description: null,
      isActive: true,
      ...input,
    }))
  const key = specialItemKey(detail.item.name)
  const orders = new Map(detail.uses.map((use) => [use.workOrderId, use.orderNumber]))
  const failed: string[] = []
  for (const [orderId, orderNumber] of orders) {
    try {
      // Read the order again: the list may be older than someone's last edit.
      const order = await window.api.getWorkOrderById(orderId)
      const lineItems = order && linkLines(order, detail.item.kind, key, item.id)
      if (!lineItems) continue
      await window.api.updateWorkOrder(orderId, {
        invoiceDraft: { ...order.invoiceDraft, lineItems },
      })
    } catch {
      failed.push(orderNumber)
    }
  }
  return { item, failed }
}
