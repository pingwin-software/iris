package api

import (
	"net/http"
	"net/url"
	"testing"

	"github.com/LosBobes/iris/iris-api/internal/domain"
)

func createSpecialOrder(t *testing.T, f processFixture, token, client, issueDate, lines string) {
	t.Helper()
	body := `{"clientName":"` + client + `","jobDescription":"Posao","issueDate":"` + issueDate + `","issuedBy":"admin",
		"invoiceDraft":{"status":"draft","lineItems":[` + lines + `]}}`
	if code, raw := f.do(t, token, http.MethodPost, "/work-orders", body); code != http.StatusCreated {
		t.Fatalf("create order = %d %s", code, raw)
	}
}

func TestSpecialItemsGroupLinesAndHideCost(t *testing.T) {
	f := newModuleFixture(t, false)
	catalogID := createCatalogItemFor(t, f, f.admin, "A-1")
	createSpecialOrder(t, f, f.admin, "Stari", "2031-01-10",
		`{"id":"a","kind":"service","description":"Montaža  50/50 & više","quantity":2,"unit":"kom","unitPrice":100,"unitCost":60}`)
	createSpecialOrder(t, f, f.admin, "Novi", "2031-02-10",
		`{"id":"a","kind":"service","description":"**montaža** 50/50 & više","quantity":1,"unit":"set","unitPrice":150,"unitCost":null},
		 {"id":"b","kind":"goods","description":"Montaža 50/50 & više","quantity":1,"unit":"kom","unitPrice":5,"unitCost":1},
		 {"id":"c","kind":"goods","description":"Iz cenovnika","quantity":1,"unit":"kom","unitPrice":5,"catalogItemId":"`+catalogID+`"}`)
	createSpecialOrder(t, f, f.otherAdmin, "Tuđi", "2031-03-10",
		`{"id":"a","kind":"service","description":"Tuđa montaža","quantity":1,"unit":"kom","unitPrice":1,"unitCost":null}`)

	path := "/special-items?q=" + url.QueryEscape("montaza")
	code, body := f.do(t, f.admin, http.MethodGet, path, "")
	list := decodeInto[domain.SpecialItemListResult](t, code, http.StatusOK, body)
	if list.Total != 2 {
		t.Fatalf("items = %+v", list)
	}
	code, body = f.do(t, f.admin, http.MethodGet, path+"&kind=service", "")
	list = decodeInto[domain.SpecialItemListResult](t, code, http.StatusOK, body)
	if list.Total != 1 {
		t.Fatalf("services = %+v", list)
	}
	item := list.Items[0]
	if item.OrderCount != 2 || item.LastUnitPrice != 150 || item.Unit != "set" || item.Revenue != 350 ||
		item.LastUnitCost == nil || *item.LastUnitCost != 60 || *item.Profit != 80 || *item.UncostedLines != 1 {
		t.Fatalf("item = %+v", item)
	}

	uses := "/special-items/uses?kind=service&name=" + url.QueryEscape("MONTAŽA 50/50 & više")
	code, body = f.do(t, f.operator, http.MethodGet, uses, "")
	detail := decodeInto[domain.SpecialItemDetail](t, code, http.StatusOK, body)
	if len(detail.Uses) != 2 || detail.Uses[0].ClientName != "Novi" || detail.Uses[1].UnitPrice != 100 {
		t.Fatalf("uses = %+v", detail.Uses)
	}
	if detail.Item.LastUnitCost != nil || detail.Item.Profit != nil || detail.Item.UncostedLines != nil || detail.Uses[1].UnitCost != nil {
		t.Fatalf("operator received cost data: %s", body)
	}

	code, body = f.do(t, f.admin, http.MethodGet, path+"&limit=1&offset=1", "")
	if page := decodeInto[domain.SpecialItemListResult](t, code, http.StatusOK, body); page.Total != 2 || len(page.Items) != 1 {
		t.Fatalf("page = %+v", page)
	}
	if code, _ = f.do(t, f.admin, http.MethodGet, "/special-items/uses?kind=service&name=nema", ""); code != http.StatusNotFound {
		t.Fatalf("missing item = %d", code)
	}
	if code, _ = f.do(t, f.admin, http.MethodGet, "/special-items?kind=x", ""); code != http.StatusBadRequest {
		t.Fatalf("bad kind = %d", code)
	}
	if code, _ = f.do(t, "", http.MethodGet, "/special-items", ""); code != http.StatusUnauthorized {
		t.Fatalf("anonymous = %d", code)
	}
}
