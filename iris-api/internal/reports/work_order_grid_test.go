package reports

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"github.com/LosBobes/iris/iris-api/internal/domain"
	"github.com/LosBobes/iris/iris-api/internal/printlayout"
)

func gridSettings(layout domain.PrintLayout) domain.OrganizationSettings {
	settings := printSettings(domain.DefaultPDFSections(), "", domain.DefaultBillingDefaults())
	settings.PrintLayout = &layout
	return settings
}

func gridOrder() domain.WorkOrder {
	return domain.WorkOrder{
		OrderNumber:    "RN-2026-00100",
		ClientName:     "Grafika Test",
		JobDescription: "Etikete",
		InvoiceDraft: domain.InvoiceDraft{LineItems: []domain.InvoiceLineItem{
			{Description: "Vizit karte", Quantity: 100, Unit: "kom", UnitPrice: 12.5},
		}},
	}
}

func layoutWithout(ids ...string) domain.PrintLayout {
	layout := printlayout.Default()
	kept := layout.Blocks[:0]
	for _, b := range layout.Blocks {
		drop := false
		for _, id := range ids {
			drop = drop || b.ID == id
		}
		if !drop {
			kept = append(kept, b)
		}
	}
	layout.Blocks = kept
	return layout
}

// Every block of the layout is placed once, with the grid coordinates turned
// into the inline style the web print sheet emits too (printBlockStyle).
func TestGridLayoutPlacesBlocks(t *testing.T) {
	html, err := RenderWorkOrderHTML(gridOrder(), PrintContext{}, gridSettings(printlayout.Default()))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(html, `class="work-order-print-grid"`) {
		t.Fatal("no grid body")
	}
	if strings.Contains(html, `class="work-order-print-body`) {
		t.Error("the built-in body is still rendered beside the grid")
	}
	for _, b := range printlayout.Default().Blocks {
		want := fmt.Sprintf(`data-block="%s" style="grid-column: %d / span %d; grid-row: %d / span %d"`, b.ID, b.X+1, b.W, b.Y+1, b.H)
		if got := strings.Count(html, want); got != 1 {
			t.Errorf("block %s: %d matches for %s", b.ID, got, want)
		}
	}
	if want := `data-block="items" style="grid-column: 1 / span 9; grid-row: 6 / span 10"`; !strings.Contains(html, want) {
		t.Errorf("missing %s", want)
	}
}

func TestGridLayoutOmitsAbsentBlocks(t *testing.T) {
	order := gridOrder()
	html, err := RenderWorkOrderHTML(order, PrintContext{}, gridSettings(layoutWithout("delivery", "signature", "billing")))
	if err != nil {
		t.Fatal(err)
	}
	for _, gone := range []string{`data-block="delivery"`, `data-block="signature"`, `data-block="billing"`, "IZDAO / IZVRŠILAC", "work-order-print-checkbox\""} {
		if strings.Contains(html, gone) {
			t.Errorf("switched-off content still rendered: %s", gone)
		}
	}
	if !strings.Contains(html, `data-block="note"`) {
		t.Error("the note block is gone too")
	}
}

// A block with nothing to show still draws its box and label, so the grid
// keeps its shape and the box can be filled in by pen.
func TestGridLayoutEmptyOptionalBlocks(t *testing.T) {
	html, err := RenderWorkOrderHTML(gridOrder(), PrintContext{}, gridSettings(printlayout.Default()))
	if err != nil {
		t.Fatal(err)
	}
	for id, label := range map[string]string{"parcels": "PAKETI", "finishing": "DORADA", "shippingAddress": "ADRESA ZA DOSTAVU:", "note": "NAPOMENA"} {
		start := strings.Index(html, `data-block="`+id+`"`)
		if start < 0 {
			t.Errorf("block %s missing", id)
			continue
		}
		rest := html[start:]
		if end := strings.Index(rest[1:], `data-block="`); end > 0 {
			rest = rest[:end]
		}
		if !strings.Contains(rest, label) {
			t.Errorf("block %s lacks its label %q", id, label)
		}
	}
}

func TestNilLayoutKeepsBuiltInMarkup(t *testing.T) {
	html, err := RenderWorkOrderHTML(gridOrder(), PrintContext{}, printSettings(domain.DefaultPDFSections(), "", domain.DefaultBillingDefaults()))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(html, `class="work-order-print-grid"`) || strings.Contains(html, "data-block=") {
		t.Error("grid markup without a layout")
	}
	if !strings.Contains(html, `class="work-order-print-body"`) {
		t.Error("the built-in body is missing")
	}
}

// Text far too long for its block stays inside it: the sheet is still one page.
func TestGridLayoutLongTextStaysOnOnePage(t *testing.T) {
	layout := printlayout.Default()
	for i := range layout.Blocks {
		if layout.Blocks[i].ID == "finishing" {
			layout.Blocks[i].W, layout.Blocks[i].H = 2, 2
		}
	}
	order := gridOrder()
	finishing := strings.Repeat("Savijanje i heftanje, pakovati po 50. ", 80)
	note := strings.Repeat("Zvati pre isporuke. ", 150)
	order.JobDetails = &domain.JobDetails{FinishingNote: &finishing}
	order.Note = &note
	pdf, err := RenderWorkOrderPDF(context.Background(), order, PrintContext{}, gridSettings(layout))
	if err != nil {
		t.Skipf("no headless browser: %v", err)
	}
	if got := pdfPageCount(pdf); got != 1 {
		t.Errorf("expected 1 page, got %d", got)
	}
}
