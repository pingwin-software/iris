package specialitems

import (
	"testing"

	"github.com/LosBobes/iris/iris-api/internal/domain"
)

func TestGroupKeepsCancelledOrdersOutOfTotals(t *testing.T) {
	cost := 4.0
	order := func(id string, status domain.WorkOrderStatus) domain.WorkOrder {
		return domain.WorkOrder{ID: id, Status: status, InvoiceDraft: domain.InvoiceDraft{LineItems: []domain.InvoiceLineItem{
			{ID: "1", Kind: domain.InvoiceLineItemKindService, Description: "Nosač", Quantity: 2, UnitPrice: 10, UnitCost: &cost},
			{ID: "2", Kind: domain.InvoiceLineItemKindService, Description: " ", Quantity: 1, UnitPrice: 10},
		}}}
	}
	groups := Group([]domain.WorkOrder{order("a", domain.WorkOrderStatusCancelled), order("b", domain.WorkOrderStatusNew)})
	if len(groups) != 1 {
		t.Fatalf("groups = %+v", groups)
	}
	item := groups[0].Item
	if item.OrderCount != 2 || len(groups[0].Uses) != 2 || item.Revenue != 20 || *item.Profit != 12 {
		t.Fatalf("item = %+v", item)
	}
}
