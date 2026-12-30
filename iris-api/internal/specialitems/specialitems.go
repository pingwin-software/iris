// Package specialitems derives the special (ad-hoc) items of an organization
// from its work-order lines. apps/web/src/lib/special-items.ts is its twin for
// fixture mode; keep them in step.
package specialitems

import (
	"strings"

	"github.com/LosBobes/iris/iris-api/internal/domain"
	"github.com/LosBobes/iris/iris-api/internal/richtext"
)

type key struct {
	kind domain.InvoiceLineItemKind
	name string
}

// NameKey is the form names are compared in: no bold markers, single spaces,
// lower case.
func NameKey(name string) string {
	return strings.ToLower(displayName(name))
}

func displayName(name string) string {
	return strings.Join(strings.Fields(richtext.Strip(name)), " ")
}

// Group returns every special item of the orders, with its uses. Orders must
// come newest first: the first line seen names the item and gives its latest
// price, and items keep that order (most recently used first).
func Group(orders []domain.WorkOrder) []domain.SpecialItemDetail {
	index := make(map[key]int)
	groups := make([]domain.SpecialItemDetail, 0)
	for _, order := range orders {
		seen := make(map[key]bool)
		for _, line := range order.InvoiceDraft.LineItems {
			if line.CatalogItemID != nil && *line.CatalogItemID != "" {
				continue
			}
			name := displayName(line.Description)
			if name == "" {
				continue
			}
			k := key{kind: line.Kind, name: strings.ToLower(name)}
			at, ok := index[k]
			if !ok {
				at = len(groups)
				index[k] = at
				groups = append(groups, domain.SpecialItemDetail{
					Item: domain.SpecialItem{
						Name:          name,
						Kind:          line.Kind,
						Unit:          line.Unit,
						LastUnitPrice: line.UnitPrice,
						LastUsedOn:    order.IssueDate,
						Profit:        new(float64),
						UncostedLines: new(int),
					},
				})
			}
			group := &groups[at]
			group.Uses = append(group.Uses, domain.SpecialItemUse{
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
			item := &group.Item
			if !seen[k] {
				seen[k] = true
				item.OrderCount++
			}
			if line.UnitCost == nil {
				*item.UncostedLines++
			} else if item.LastUnitCost == nil {
				cost := *line.UnitCost
				item.LastUnitCost = &cost
			}
			if order.Status == domain.WorkOrderStatusCancelled {
				continue
			}
			item.Revenue += line.UnitPrice * line.Quantity
			if line.UnitCost != nil {
				*item.Profit += (line.UnitPrice - *line.UnitCost) * line.Quantity
			}
		}
	}
	return groups
}

// StripCost removes the admin-only figures from an item and its uses.
func StripCost(detail *domain.SpecialItemDetail) {
	detail.Item.LastUnitCost = nil
	detail.Item.Profit = nil
	detail.Item.UncostedLines = nil
	for i := range detail.Uses {
		detail.Uses[i].UnitCost = nil
	}
}
