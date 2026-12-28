package reports

import (
	"context"
	"encoding/base64"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/chromedp/cdproto/emulation"
	"github.com/chromedp/chromedp"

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
	if strings.Contains(html, `class="work-order-print-grid"`) || strings.Contains(html, "data-block=") || strings.Contains(html, "data-block-title=") {
		t.Error("grid markup without a layout")
	}
	if !strings.Contains(html, `class="work-order-print-body"`) {
		t.Error("the built-in body is missing")
	}
}

// smallFinishingLayout is the default layout with Dorada at its minimum size.
func smallFinishingLayout() domain.PrintLayout {
	layout := printlayout.Default()
	for i := range layout.Blocks {
		if layout.Blocks[i].ID == "finishing" {
			layout.Blocks[i].W, layout.Blocks[i].H = 2, 2
		}
	}
	return layout
}

// overflowingOrder has a Dorada and a Napomena far too long for their blocks.
// Each text starts and ends with a word found nowhere else in it.
func overflowingOrder() domain.WorkOrder {
	order := gridOrder()
	finishing := "PRVADORADA " + strings.Repeat("Savijanje i heftanje, pakovati po 50. ", 80) + "ZADNJADORADA"
	note := "PRVANAPOMENA " + strings.Repeat("Zvati pre isporuke. ", 150) + "ZADNJANAPOMENA"
	order.JobDetails = &domain.JobDetails{FinishingNote: &finishing}
	order.Note = &note
	return order
}

// Text far too long for its block is not cut: the sheet gets a second page.
func TestGridLayoutLongTextContinuesOnNextPage(t *testing.T) {
	pdf, err := RenderWorkOrderPDF(context.Background(), overflowingOrder(), PrintContext{}, gridSettings(smallFinishingLayout()))
	if err != nil {
		t.Skipf("no headless browser: %v", err)
	}
	if got := pdfPageCount(pdf); got < 2 {
		t.Errorf("expected a continuation page, got %d page(s)", got)
	}
}

type overflowBlock struct {
	Overflow   bool   `json:"overflow"`
	MarkerLast bool   `json:"markerLast"`
	Marker     string `json:"marker"`
	Scrolls    bool   `json:"scrolls"`
	Text       string `json:"text"`
	HTML       string `json:"html"`
	Reparsed   string `json:"reparsed"`
}

type overflowSection struct {
	ID      string `json:"id"`
	Heading string `json:"heading"`
	Text    string `json:"text"`
	HTML    string `json:"html"`
}

type overflowReport struct {
	Blocks   map[string]overflowBlock `json:"blocks"`
	Marked   []string                 `json:"marked"`
	Hidden   bool                     `json:"hidden"`
	Title    string                   `json:"title"`
	Sections []overflowSection        `json:"sections"`
	Outside  []string                 `json:"outside"`
	Items    string                   `json:"items"`
}

// What the fit script made of the sheet: every block's state on the first
// page and the sections of the continuation page.
const overflowReportJS = `(() => {
  const blocks = {};
  document.querySelectorAll('.work-order-print-grid > .work-order-print-block').forEach((b) => {
    const more = b.querySelector(':scope > .work-order-print-more');
    const probe = document.createElement('div');
    probe.innerHTML = b.innerHTML;
    blocks[b.dataset.block] = {
      overflow: b.hasAttribute('data-overflow'),
      markerLast: !!more && b.lastElementChild === more,
      marker: more ? more.textContent : '',
      scrolls: b.scrollHeight > b.clientHeight,
      text: b.textContent,
      html: b.innerHTML,
      reparsed: probe.innerHTML,
    };
  });
  const cont = document.querySelector('.work-order-print-continuation');
  const note = document.querySelector('.work-order-print-items-continued');
  return {
    blocks,
    marked: Array.from(document.querySelectorAll('[data-overflow]')).map((b) => b.dataset.block),
    hidden: cont.hidden,
    title: cont.querySelector('.work-order-print-continuation-title span:last-child').textContent,
    sections: Array.from(cont.querySelectorAll('.work-order-print-continuation-section')).map((s) => {
      const heading = s.querySelector('.work-order-print-continuation-heading');
      return { id: s.dataset.block, heading: heading ? heading.textContent : '', text: s.textContent, html: s.innerHTML };
    }),
    outside: ` + textOutsideBlocksJS + `,
    items: note ? note.textContent : '',
  };
})()`

func overflowReportOf(t *testing.T, order domain.WorkOrder, layout domain.PrintLayout) overflowReport {
	t.Helper()
	html, err := RenderWorkOrderHTML(order, PrintContext{}, gridSettings(layout))
	if err != nil {
		t.Fatal(err)
	}
	var report overflowReport
	evalPrintSheet(t, html, overflowReportJS, &report)
	return report
}

const printMoreMarker = "NASTAVAK NA SLEDEĆOJ STRANI →"

// A block that cannot hold its text keeps what fits, says that there is more,
// and the continuation page prints the whole text under the block's heading.
func TestGridOverflowKeepsWholeContent(t *testing.T) {
	report := overflowReportOf(t, overflowingOrder(), smallFinishingLayout())
	if got := strings.Join(report.Marked, ","); got != "finishing,note" {
		t.Errorf("blocks marked as overflowing: %q, want finishing,note", got)
	}
	for _, line := range report.Outside {
		t.Errorf("text outside its block: %s", line)
	}
	want := map[string][3]string{
		"finishing": {"DORADA", "PRVADORADA", "ZADNJADORADA"},
		"note":      {"NAPOMENA", "PRVANAPOMENA", "ZADNJANAPOMENA"},
	}
	for id, words := range want {
		block := report.Blocks[id]
		if !block.MarkerLast || block.Marker != printMoreMarker {
			t.Errorf("%s: the block does not end with the marker (%q)", id, block.Marker)
		}
		if block.Scrolls {
			t.Errorf("%s: still taller than its block", id)
		}
		if !strings.Contains(block.Text, words[1]) || strings.Contains(block.Text, words[2]) {
			t.Errorf("%s: the first page should show the start of the text and not its end", id)
		}
	}
	if report.Hidden || report.Title != "NASTAVAK" {
		t.Errorf("continuation hidden=%v title=%q", report.Hidden, report.Title)
	}
	if len(report.Sections) != 2 || report.Sections[0].ID != "finishing" || report.Sections[1].ID != "note" {
		t.Fatalf("continuation sections: %+v", report.Sections)
	}
	for _, section := range report.Sections {
		words := want[section.ID]
		if section.Heading != words[0] {
			t.Errorf("%s: heading %q, want %q", section.ID, section.Heading, words[0])
		}
		if !strings.Contains(section.Text, words[1]) || !strings.Contains(section.Text, words[2]) {
			t.Errorf("%s: the continuation does not hold the whole text", section.ID)
		}
		if strings.Contains(section.Text, printMoreMarker) {
			t.Errorf("%s: the marker was copied to the continuation", section.ID)
		}
	}
}

// One paragraph with no line to drop is cut back to whole words.
func TestGridOverflowOfOneLongParagraph(t *testing.T) {
	layout := printlayout.Default()
	for i := range layout.Blocks {
		if layout.Blocks[i].ID == "description" {
			layout.Blocks[i].W, layout.Blocks[i].H = 4, 2
		}
	}
	order := gridOrder()
	order.JobDescription = "POCETAK " + strings.Repeat("etikete na rolni ", 180) + "KRAJ"
	report := overflowReportOf(t, order, layout)
	block := report.Blocks["description"]
	if !block.Overflow || !block.MarkerLast || block.Scrolls {
		t.Fatalf("description: overflow=%v markerLast=%v scrolls=%v", block.Overflow, block.MarkerLast, block.Scrolls)
	}
	if !strings.Contains(block.Text, "POCETAK etikete na rolni") || strings.Contains(block.Text, "KRAJ") {
		t.Errorf("the first page should hold a prefix of the paragraph: %q", block.Text)
	}
	if strings.Contains(block.Text, "rol…") || strings.Contains(block.Text, "etik…") {
		t.Errorf("the paragraph was cut inside a word: %q", block.Text)
	}
	for _, line := range report.Outside {
		t.Errorf("text outside its block: %s", line)
	}
	if len(report.Sections) != 1 || !strings.Contains(report.Sections[0].Text, "KRAJ") {
		t.Errorf("continuation sections: %+v", report.Sections)
	}
}

// Bold spans survive: whole on the continuation, never half-open on page one.
func TestGridOverflowKeepsBoldSpans(t *testing.T) {
	order := overflowingOrder()
	note := *order.Note + " **važno**"
	order.Note = &note
	report := overflowReportOf(t, order, smallFinishingLayout())
	block := report.Blocks["note"]
	if block.HTML != block.Reparsed {
		t.Error("the trimmed block holds broken markup")
	}
	if strings.Contains(block.HTML, "<strong></strong>") {
		t.Error("an empty bold span was left on the first page")
	}
	var section string
	for _, s := range report.Sections {
		if s.ID == "note" {
			section = s.HTML
		}
	}
	if !strings.Contains(section, "<strong>važno</strong>") {
		t.Errorf("the continuation lost the bold span: %q", section)
	}
}

// Stavke that move and a block that overflows share the continuation page,
// each under its heading, in the order they have on the sheet.
func TestGridOverflowWithStavke(t *testing.T) {
	order := overflowingOrder()
	order.Note = nil
	for i := 0; i < 60; i++ {
		order.InvoiceDraft.LineItems = append(order.InvoiceDraft.LineItems, domain.InvoiceLineItem{
			Description: fmt.Sprintf("Vizit karte 350g mat plastifikacija obostrano %d", i+1), Quantity: 100, Unit: "kom", UnitPrice: 12.5,
		})
	}
	report := overflowReportOf(t, order, smallFinishingLayout())
	if len(report.Sections) != 2 || report.Sections[0].ID != "items" || report.Sections[1].ID != "finishing" {
		t.Fatalf("continuation sections: %+v", report.Sections)
	}
	if report.Sections[0].Heading != "STAVKE" || report.Title != "NASTAVAK" {
		t.Errorf("heading %q, title %q", report.Sections[0].Heading, report.Title)
	}
	if !strings.Contains(report.Items, "JOŠ ") {
		t.Errorf("the Stavke note is missing: %q", report.Items)
	}
	if !strings.Contains(report.Sections[0].Text, "obostrano 60") {
		t.Error("the moved Stavke rows are not on the continuation")
	}
}

// Only Stavke overflow: the continuation page reads as it always did.
func TestGridOverflowOfStavkeAlone(t *testing.T) {
	order := gridOrder()
	for i := 0; i < 60; i++ {
		order.InvoiceDraft.LineItems = append(order.InvoiceDraft.LineItems, domain.InvoiceLineItem{
			Description: fmt.Sprintf("Vizit karte 350g mat plastifikacija obostrano %d", i+1), Quantity: 100, Unit: "kom", UnitPrice: 12.5,
		})
	}
	report := overflowReportOf(t, order, printlayout.Default())
	if report.Hidden || report.Title != "STAVKE (NASTAVAK)" || len(report.Marked) != 0 {
		t.Errorf("hidden=%v title=%q marked=%v", report.Hidden, report.Title, report.Marked)
	}
	for _, section := range report.Sections {
		if section.Heading != "" {
			t.Errorf("a lone Stavke continuation needs no heading, got %q", section.Heading)
		}
	}
}

// The common case: everything fits, so there is no marker and no second page.
func TestGridNothingOverflowsOnePage(t *testing.T) {
	str := func(s string) *string { return &s }
	order := gridOrder()
	order.Note = str("Zvati pre isporuke.")
	order.JobDetails = &domain.JobDetails{FinishingNote: str("Ojačati ivice")}
	report := overflowReportOf(t, order, printlayout.Default())
	if len(report.Marked) != 0 || !report.Hidden || len(report.Sections) != 0 {
		t.Errorf("marked=%v hidden=%v sections=%d", report.Marked, report.Hidden, len(report.Sections))
	}
	// A layout without the optional blocks: the script has nothing to trip on.
	bare := overflowReportOf(t, order, layoutWithout("finishing", "parcels", "delivery", "billing", "shippingAddress", "signature", "completionDate"))
	if len(bare.Marked) != 0 || !bare.Hidden {
		t.Errorf("bare layout: marked=%v hidden=%v", bare.Marked, bare.Hidden)
	}
	pdf, err := RenderWorkOrderPDF(context.Background(), order, PrintContext{}, gridSettings(printlayout.Default()))
	if err != nil {
		t.Skipf("no headless browser: %v", err)
	}
	if got := pdfPageCount(pdf); got != 1 {
		t.Errorf("expected 1 page, got %d", got)
	}
}

// minimumLayout places every block at its minimum size, shelf by shelf.
func minimumLayout(t *testing.T) domain.PrintLayout {
	t.Helper()
	layout := domain.PrintLayout{Version: printlayout.Version}
	x, y, shelf := 0, 0, 0
	for _, spec := range printlayout.Specs() {
		if x+spec.MinW > printlayout.Columns {
			x, y, shelf = 0, y+shelf, 0
		}
		layout.Blocks = append(layout.Blocks, domain.PrintLayoutBlock{ID: spec.ID, X: x, Y: y, W: spec.MinW, H: spec.MinH})
		x += spec.MinW
		shelf = max(shelf, spec.MinH)
	}
	if err := printlayout.Validate(layout); err != nil {
		t.Fatalf("minimum layout is invalid: %v", err)
	}
	return layout
}

// evalPrintSheet opens the rendered sheet under print media in the shared
// headless browser, lets its fit script run and evaluates js into out.
func evalPrintSheet(t *testing.T, html, js string, out any) {
	t.Helper()
	execPath, err := resolveBrowserPath()
	if err != nil {
		t.Skipf("no headless browser: %v", err)
	}
	shared, err := sharedBrowser(execPath)
	if err != nil {
		t.Skipf("no headless browser: %v", err)
	}
	tab, cancelTab := chromedp.NewContext(shared)
	defer cancelTab()
	tab, cancelTimeout := context.WithTimeout(tab, 15*time.Second)
	defer cancelTimeout()
	dataURI := "data:text/html;base64," + base64.StdEncoding.EncodeToString([]byte(html))
	if err := chromedp.Run(tab,
		emulation.SetEmulatedMedia().WithMedia("print"),
		chromedp.EmulateViewport(794, 1123),
		chromedp.Navigate(dataURI),
		chromedp.Evaluate(js, out),
	); err != nil {
		t.Fatalf("evaluate print sheet: %v", err)
	}
}

// Every piece of text that lies outside its block's box, in any direction:
// overflow to the top or left is cut without the fit pass ever seeing it.
const textOutsideBlocksJS = `(() => {
  const bad = [];
  document.querySelectorAll('.work-order-print-grid > .work-order-print-block').forEach((block) => {
    const box = block.getBoundingClientRect();
    block.querySelectorAll('*').forEach((el) => {
      if (el.children.length || !el.textContent.trim()) return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      if (r.top < box.top - 1 || r.bottom > box.bottom + 1 || r.left < box.left - 1 || r.right > box.right + 1) {
        bad.push(block.dataset.block + ': "' + el.textContent.trim().slice(0, 30) + '" top ' + Math.round(r.top - box.top) + ' bottom ' + Math.round(r.bottom - box.bottom));
      }
    });
  });
  return bad;
})()`

// The minimum sizes are the editor's promise that a saved sheet stays
// readable: an ordinary order, with only the built-in delivery options, prints
// whole even when every block is as small as the rules allow.
func TestGridLayoutMinimumBlocksCutNothing(t *testing.T) {
	str := func(s string) *string { return &s }
	num := func(v float64) *float64 { return &v }
	order := gridOrder()
	order.ClientName = "Pekara Zlatni Klas"
	order.JobDescription = "Roll-up stalak 85x200, štampa velikog formata"
	order.Note = str("Zvati pre isporuke.")
	order.ExecutedBy = str("ana.jovic")
	order.Price = num(18100)
	order.JobDetails = &domain.JobDetails{FinishingNote: str("Ojačati ivice")}
	order.Shipping.ShippingAddress = str("Narodnog fronta 45, Novi Sad")
	order.Shipping.Packages = []domain.ShippingPackage{{WeightKg: num(6.5)}, {WeightKg: num(6.5)}}
	order.Shipping.EstimatedPostage = num(650)

	html, err := RenderWorkOrderHTML(order, PrintContext{}, gridSettings(minimumLayout(t)))
	if err != nil {
		t.Fatal(err)
	}
	var outside []string
	evalPrintSheet(t, html, textOutsideBlocksJS, &outside)
	for _, line := range outside {
		t.Errorf("text outside its block: %s", line)
	}
}
