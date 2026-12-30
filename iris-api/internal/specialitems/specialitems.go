// Package specialitems holds the rules for special items: work typed onto an
// order by hand, kept in the catalog under a flag (domain.CatalogItem.IsSpecial).
// apps/web/src/lib/special-items.ts is its twin for fixture mode; keep them in
// step.
package specialitems

import (
	"math"
	"strings"

	"github.com/LosBobes/iris/iris-api/internal/domain"
	"github.com/LosBobes/iris/iris-api/internal/richtext"
)

// Name is a line's description as a catalog name: no bold markers, single
// spaces.
func Name(description string) string {
	return strings.Join(strings.Fields(richtext.Strip(description)), " ")
}

// NameKey is the form names are compared in.
func NameKey(name string) string {
	return strings.ToLower(Name(name))
}

// KindOf is the catalog kind of an order line.
func KindOf(kind domain.InvoiceLineItemKind) domain.CatalogItemKind {
	if kind == domain.InvoiceLineItemKindGoods {
		return domain.CatalogItemKindArticle
	}
	return domain.CatalogItemKindService
}

// NetPrice is the catalog (net) price a line's unit price stands for, or nil
// when the line has no price yet. On an otkup order goods are priced with PDV,
// so it comes out at the item's own rate.
func NetPrice(line domain.InvoiceLineItem, document *domain.BillingDocumentType, taxGroup string) *float64 {
	price := line.UnitPrice
	if price <= 0 {
		return nil
	}
	if line.Kind == domain.InvoiceLineItemKindGoods && document != nil &&
		*document == domain.BillingDocumentTypeCashCollection {
		switch taxGroup {
		case "E":
			price /= 1.1
		case "A":
		default:
			price /= 1.2
		}
	}
	price = math.Round(price*100) / 100
	return &price
}

// Usage sums up the order lines linked to a catalog item. Orders must come
// newest first: the first line seen gives the latest price.
func Usage(orders []domain.WorkOrder, catalogItemID string) domain.CatalogItemUsage {
	usage := domain.CatalogItemUsage{
		Profit:        new(float64),
		UncostedLines: new(int),
		Uses:          make([]domain.CatalogItemUse, 0),
	}
	for _, order := range orders {
		used := false
		for _, line := range order.InvoiceDraft.LineItems {
			if line.CatalogItemID == nil || *line.CatalogItemID != catalogItemID {
				continue
			}
			used = true
			if usage.LastUnitPrice == nil {
				price, date := line.UnitPrice, order.IssueDate
				usage.LastUnitPrice, usage.LastUsedOn = &price, &date
			}
			usage.Uses = append(usage.Uses, domain.CatalogItemUse{
				WorkOrderID:         order.ID,
				OrderNumber:         order.OrderNumber,
				ClientName:          order.ClientName,
				Status:              order.Status,
				IssueDate:           order.IssueDate,
				BillingDocumentType: order.BillingDocumentType,
				LineID:              line.ID,
				Quantity:            line.Quantity,
				Unit:                line.Unit,
				UnitPrice:           line.UnitPrice,
				UnitCost:            line.UnitCost,
			})
			if line.UnitCost == nil {
				*usage.UncostedLines++
			} else if usage.LastUnitCost == nil {
				cost := *line.UnitCost
				usage.LastUnitCost = &cost
			}
			if order.Status == domain.WorkOrderStatusCancelled {
				continue
			}
			usage.Revenue += line.UnitPrice * line.Quantity
			if line.UnitCost != nil {
				*usage.Profit += (line.UnitPrice - *line.UnitCost) * line.Quantity
			}
		}
		if used {
			usage.OrderCount++
		}
	}
	return usage
}

// StripCost removes the admin-only figures.
func StripCost(usage *domain.CatalogItemUsage) {
	usage.LastUnitCost = nil
	usage.Profit = nil
	usage.UncostedLines = nil
	for i := range usage.Uses {
		usage.Uses[i].UnitCost = nil
	}
}
