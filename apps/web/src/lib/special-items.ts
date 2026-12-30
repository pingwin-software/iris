import { stripRichText } from '@/lib/rich-text'
import { catalogKindFor, netCatalogPrice } from '@/lib/work-orders/catalog-price-sync'
import { vatRateForTaxGroup } from '@/shared/utils/vat'
import type { CatalogItem, CatalogItemKind, CatalogItemUsage } from '@/types/catalog'
import type { InvoiceLineItem, WorkOrder } from '@/types/work-order'

// Fixture-mode twin of iris-api/internal/specialitems and internal/store/special_items.go:
// work typed onto an order by hand is kept in the catalog as a special item.

/** The item's name in the catalog: no bold markers, single spaces. */
export function specialItemName(description: string | null | undefined): string {
  return stripRichText(description).trim().replace(/\s+/g, ' ')
}

/** The form names are compared in. */
export function specialItemKey(description: string | null | undefined): string {
  return specialItemName(description).toLowerCase()
}

/** The order lines of one catalog item, summed up. Orders come newest first. */
export function catalogItemUsage(orders: WorkOrder[], catalogItemId: string): CatalogItemUsage {
  const usage: CatalogItemUsage = {
    orderCount: 0,
    lastUnitPrice: null,
    lastUsedOn: null,
    revenue: 0,
    lastUnitCost: null,
    profit: 0,
    uncostedLines: 0,
    uses: [],
  }
  for (const order of orders) {
    const lines = order.invoiceDraft.lineItems.filter((line) => line.catalogItemId === catalogItemId)
    if (lines.length > 0) usage.orderCount += 1
    for (const line of lines) {
      const unitCost = line.unitCost ?? null
      usage.lastUnitPrice ??= line.unitPrice
      usage.lastUsedOn ??= order.issueDate
      usage.uses.push({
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
      if (unitCost === null) usage.uncostedLines = (usage.uncostedLines ?? 0) + 1
      else usage.lastUnitCost ??= unitCost
      if (order.status === 'cancelled') continue
      usage.revenue += line.unitPrice * line.quantity
      if (unitCost !== null) usage.profit = (usage.profit ?? 0) + (line.unitPrice - unitCost) * line.quantity
    }
  }
  return usage
}

export interface SpecialItemCatalog {
  items: () => CatalogItem[]
  create: (item: Omit<CatalogItem, 'id' | 'code'>) => CatalogItem
  update: (id: string, changes: Partial<CatalogItem>) => void
  /** Whether another order, or a stock movement, needs the item as it is. */
  usedElsewhere: (id: string) => boolean
}

const matches = (item: CatalogItem, kind: CatalogItemKind, key: string): boolean =>
  item.kind === kind && specialItemKey(item.name) === key

function findItem(items: CatalogItem[], kind: CatalogItemKind, key: string): CatalogItem | undefined {
  const named = items.filter((item) => matches(item, kind, key))
  return named.find((item) => !item.isSpecial && item.isActive) ?? named.find((item) => item.isSpecial)
}

/**
 * The order's lines with every hand-typed one linked to the catalog item of its
 * name and kind, or to a new special item. Correcting the name of a typed line
 * renames its item while nothing else uses it. `prior` are the lines before
 * this save.
 */
export function linkSpecialLines(
  catalog: SpecialItemCatalog,
  order: Pick<WorkOrder, 'billingDocumentType' | 'invoiceDraft'>,
  prior: InvoiceLineItem[] = [],
): InvoiceLineItem[] {
  const byId = (id: string | null | undefined): CatalogItem | undefined =>
    id ? catalog.items().find((item) => item.id === id) : undefined
  const net = (line: InvoiceLineItem, taxGroup: string | null): number | null =>
    line.unitPrice > 0
      ? netCatalogPrice(line.unitPrice, line.kind, order.billingDocumentType, vatRateForTaxGroup(taxGroup))
      : null

  const lines = order.invoiceDraft.lineItems.map((line) => ({ ...line }))
  for (const line of lines) {
    const name = specialItemName(line.description)
    const key = specialItemKey(line.description)
    const kind = catalogKindFor(line.kind)
    const before = prior.find((candidate) => candidate.id === line.id)
    if (!line.catalogItemId && byId(before?.catalogItemId)?.isSpecial) {
      line.catalogItemId = before!.catalogItemId
    }

    let item: CatalogItem | undefined
    if (line.catalogItemId) {
      const linked = byId(line.catalogItemId)
      if (!linked?.isSpecial) continue
      item = linked
      const renamed =
        name !== '' &&
        before?.catalogItemId === linked.id &&
        matches(linked, catalogKindFor(before.kind), specialItemKey(before.description)) &&
        !matches(linked, kind, key)
      if (renamed) {
        item = findItem(catalog.items(), kind, key)
        const shared =
          lines.some((other) => other !== line && other.catalogItemId === linked.id) ||
          catalog.usedElsewhere(linked.id)
        if (!item && !shared) {
          catalog.update(linked.id, { name, kind })
          item = byId(linked.id)
        }
      }
    } else {
      if (!name) continue
      item = findItem(catalog.items(), kind, key)
    }

    if (!item) {
      item = catalog.create({
        name,
        kind,
        unit: line.unit,
        purchasePrice: null,
        salePrice: net(line, null),
        barcode: null,
        taxGroup: 'DJ',
        description: null,
        isActive: true,
        isSpecial: true,
      })
    } else if (item.isSpecial && item.salePrice === null) {
      const salePrice = net(line, item.taxGroup)
      if (salePrice !== null) catalog.update(item.id, { salePrice })
    }
    line.catalogItemId = item.id
  }
  return lines
}
