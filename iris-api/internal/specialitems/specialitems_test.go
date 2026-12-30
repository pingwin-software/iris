package specialitems

import (
	"testing"

	"github.com/LosBobes/iris/iris-api/internal/domain"
)

func TestUsageKeepsCancelledOrdersOutOfTotals(t *testing.T) {
	cost, id := 4.0, "cat-1"
	order := func(orderID string, status domain.WorkOrderStatus) domain.WorkOrder {
		return domain.WorkOrder{ID: orderID, Status: status, InvoiceDraft: domain.InvoiceDraft{LineItems: []domain.InvoiceLineItem{
			{ID: "1", CatalogItemID: &id, Description: "Nosač", Quantity: 2, UnitPrice: 10, UnitCost: &cost},
			{ID: "2", Description: "Nosač", Quantity: 1, UnitPrice: 10},
		}}}
	}
	usage := Usage([]domain.WorkOrder{order("a", domain.WorkOrderStatusCancelled), order("b", domain.WorkOrderStatusNew)}, id)
	if usage.OrderCount != 2 || len(usage.Uses) != 2 || usage.Revenue != 20 || *usage.Profit != 12 {
		t.Fatalf("usage = %+v", usage)
	}
}

func TestNetPriceTakesPDVOutOfOtkupGoodsOnly(t *testing.T) {
	otkup := domain.BillingDocumentTypeCashCollection
	line := domain.InvoiceLineItem{Kind: domain.InvoiceLineItemKindGoods, UnitPrice: 120}
	if got := NetPrice(line, &otkup, "DJ"); got == nil || *got != 100 {
		t.Fatalf("goods on otkup = %v", got)
	}
	if got := NetPrice(line, nil, "DJ"); got == nil || *got != 120 {
		t.Fatalf("goods on an invoice = %v", got)
	}
	line.Kind = domain.InvoiceLineItemKindService
	if got := NetPrice(line, &otkup, "DJ"); got == nil || *got != 120 {
		t.Fatalf("service on otkup = %v", got)
	}
	line.UnitPrice = 0
	if got := NetPrice(line, nil, "DJ"); got != nil {
		t.Fatalf("no price = %v", *got)
	}
}
