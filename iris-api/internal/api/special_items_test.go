package api

import (
	"net/http"
	"testing"

	"github.com/LosBobes/iris/iris-api/internal/domain"
	"github.com/LosBobes/iris/iris-api/internal/store"
)

func createSpecialOrder(t *testing.T, f processFixture, token, client, issueDate, lines string) domain.WorkOrder {
	t.Helper()
	body := `{"clientName":"` + client + `","jobDescription":"Posao","issueDate":"` + issueDate + `","issuedBy":"admin",
		"invoiceDraft":{"status":"draft","lineItems":[` + lines + `]}}`
	code, raw := f.do(t, token, http.MethodPost, "/work-orders", body)
	return decodeInto[domain.WorkOrder](t, code, http.StatusCreated, raw)
}

func TestSpecialItemsJoinCatalogAndHideCost(t *testing.T) {
	f := newModuleFixture(t, false)
	createCatalogItemFor(t, f, f.admin, "A-1")
	createSpecialOrder(t, f, f.operator, "Stari", "2031-01-10",
		`{"id":"a","kind":"service","description":"Montaža  50/50","quantity":2,"unit":"kom","unitPrice":100}`)
	order := createSpecialOrder(t, f, f.admin, "Novi", "2031-02-10",
		`{"id":"a","kind":"service","description":"**montaža** 50/50","quantity":1,"unit":"kom","unitPrice":150,"unitCost":60}`)

	code, body := f.do(t, f.operator, http.MethodGet, "/catalog-items?special=true", "")
	list := decodeInto[store.CatalogItemListResult](t, code, http.StatusOK, body)
	if list.Total != 1 || list.Items[0].Name != "Montaža 50/50" || !list.Items[0].IsSpecial {
		t.Fatalf("special items = %s", body)
	}
	id := list.Items[0].ID
	if got := order.InvoiceDraft.LineItems[0].CatalogItemID; got == nil || *got != id {
		t.Fatalf("line link = %v, want %s", got, id)
	}
	code, body = f.do(t, f.admin, http.MethodGet, "/catalog-items?special=false", "")
	if regular := decodeInto[store.CatalogItemListResult](t, code, http.StatusOK, body); regular.Total != 1 || regular.Items[0].IsSpecial {
		t.Fatalf("regular items = %s", body)
	}

	path := "/catalog-items/" + id
	code, body = f.do(t, f.admin, http.MethodGet, path+"/usage", "")
	usage := decodeInto[domain.CatalogItemUsage](t, code, http.StatusOK, body)
	if usage.OrderCount != 2 || usage.Revenue != 350 || *usage.LastUnitPrice != 150 || *usage.LastUnitCost != 60 ||
		*usage.UncostedLines != 1 || usage.Uses[0].ClientName != "Novi" {
		t.Fatalf("usage = %s", body)
	}
	code, body = f.do(t, f.operator, http.MethodGet, path+"/usage", "")
	usage = decodeInto[domain.CatalogItemUsage](t, code, http.StatusOK, body)
	if usage.LastUnitCost != nil || usage.Profit != nil || usage.UncostedLines != nil || usage.Uses[0].UnitCost != nil {
		t.Fatalf("operator received cost data: %s", body)
	}
	if code, _ = f.do(t, f.otherAdmin, http.MethodGet, path+"/usage", ""); code != http.StatusNotFound {
		t.Fatalf("another organization = %d", code)
	}
	if code, _ = f.do(t, "", http.MethodGet, path+"/usage", ""); code != http.StatusUnauthorized {
		t.Fatalf("anonymous = %d", code)
	}

	// A save that does not mention the flag keeps it; an admin can clear it.
	fields := `"code":"M","name":"Montaža 50/50","kind":"service","unit":"kom","purchasePrice":null,"salePrice":100,"barcode":null,"taxGroup":"DJ","description":null,"isActive":true`
	code, body = f.do(t, f.admin, http.MethodPut, path, `{`+fields+`}`)
	if item := decodeInto[domain.CatalogItem](t, code, http.StatusOK, body); !item.IsSpecial {
		t.Fatalf("flag lost: %s", body)
	}
	if code, body = f.do(t, f.operator, http.MethodPut, path, `{`+fields+`,"isSpecial":false}`); code != http.StatusOK {
		t.Fatalf("operator save = %d %s", code, body)
	}
	if item := decodeInto[domain.CatalogItem](t, code, http.StatusOK, body); !item.IsSpecial {
		t.Fatalf("operator cleared the flag: %s", body)
	}
	code, body = f.do(t, f.admin, http.MethodPut, path, `{`+fields+`,"isSpecial":false}`)
	if item := decodeInto[domain.CatalogItem](t, code, http.StatusOK, body); item.IsSpecial {
		t.Fatalf("flag not cleared: %s", body)
	}
}
