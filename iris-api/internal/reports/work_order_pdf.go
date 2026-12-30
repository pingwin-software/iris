package reports

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"html/template"
	"math"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/LosBobes/iris/iris-api/internal/domain"
	"github.com/LosBobes/iris/iris-api/internal/richtext"
	"github.com/chromedp/cdproto/page"
	"github.com/chromedp/chromedp"
)

type PrintCheckRow struct {
	Label   string
	Checked bool
}

// PrintItemRow is one "stavka" (line item) rendered as a table row: an
// enumerated name plus the selling price, quantity, and line-total columns. The
// numeric fields are pre-formatted and left empty when there is nothing to show
// (zero price, or a money-hidden printout) so the table never prints a bogus "0".
type PrintItemRow struct {
	Name      string
	UnitPrice string
	Quantity  string
	Total     string
}

// PrintItemLine is a PrintItemRow flattened for the template: the name plus the
// numeric cells already arranged in the shop's configured column order.
type PrintItemLine struct {
	Name   string
	Values []string
}

// printItemColumnHeader is the Serbian printout heading for a reorderable
// line-item column.
func printItemColumnHeader(column domain.PrintItemColumn) string {
	switch column {
	case domain.PrintItemColumnQuantity:
		return "KOL."
	case domain.PrintItemColumnUnitPrice:
		return "CENA"
	case domain.PrintItemColumnTotal:
		return "UKUPNO"
	}
	return ""
}

func (r PrintItemRow) valueFor(column domain.PrintItemColumn) string {
	switch column {
	case domain.PrintItemColumnQuantity:
		return r.Quantity
	case domain.PrintItemColumnUnitPrice:
		return r.UnitPrice
	case domain.PrintItemColumnTotal:
		return r.Total
	}
	return ""
}

// orderPrintItemColumns arranges the headers and every row's numeric cells into
// the shop's configured column order. An empty/partial configuration falls back
// to the default order, so the printout always renders all three columns.
func orderPrintItemColumns(
	rows []PrintItemRow,
	columns []domain.PrintItemColumn,
) ([]string, []PrintItemLine) {
	if len(columns) != len(domain.DefaultPrintItemColumns()) {
		columns = domain.DefaultPrintItemColumns()
	}
	headers := make([]string, 0, len(columns))
	for _, column := range columns {
		headers = append(headers, printItemColumnHeader(column))
	}
	lines := make([]PrintItemLine, 0, len(rows))
	for _, row := range rows {
		values := make([]string, 0, len(columns))
		for _, column := range columns {
			values = append(values, row.valueFor(column))
		}
		lines = append(lines, PrintItemLine{Name: row.Name, Values: values})
	}
	return headers, lines
}

type WorkOrderPrintData struct {
	FirmName      string
	OrderNumber   string
	ClientName    string
	ClientAddress string
	// ClientPib and ClientMb are the client's firm identifiers (PIB and matični
	// broj), printed under the address in the KLIJENT box. Empty when the order
	// has no registry client or the client has not filled them in.
	ClientPib string
	ClientMb  string
	IssueDate string
	// DescriptionLines, FinishingLines, NoteLines and ShippingAddress print as
	// typed (no forced capitals), with the operator's **bold** spans rendered.
	DescriptionLines []template.HTML
	// DescriptionColumns is how many columns the opis posla is set in (1 for a
	// short description, more for a long product list).
	DescriptionColumns int
	// ItemHeaders and ItemLines are the "stavke" table, already arranged in the
	// shop's configured line-item column order.
	ItemHeaders     []string
	ItemLines       []PrintItemLine
	TotalPrice      string
	ContactPerson   string
	DeliveryRows    []PrintCheckRow
	PlannedDate     string
	BillingRows     []PrintCheckRow
	NoteLines       []template.HTML
	ShippingAddress template.HTML
	// FinishingLines is the "DORADA" box: what the finishing crew has to do.
	FinishingLines []template.HTML
	Parcels        *PrintParcels
	Completed      bool
	CompletionDate string
	ExecutedBy     string

	// Grid is the organization's own layout (D-031), one entry per block in
	// reading order. Empty means the built-in sheet, driven by the Show* flags.
	Grid []PrintGridBlock

	// Section visibility, driven by the shop's PDF configuration.
	ShowDelivery        bool
	ShowBilling         bool
	ShowShippingAddress bool
	ShowCompletion      bool
	ShowSignatures      bool
}

// PrintGridBlock is one block of the layout, ready for CSS grid placement:
// Column and Row are 1-based grid lines, W and H the spans.
type PrintGridBlock struct {
	ID          string
	Column, Row int
	W, H        int
	// Title heads the block's section of the continuation page when its
	// content does not fit; empty for blocks that only ever shrink.
	Title string
}

// printBlockTitles names the blocks whose content can continue on the next
// page. Dates and the signature hold one value and only shrink.
var printBlockTitles = map[string]string{
	"client":          "KLIJENT",
	"description":     "OPIS POSLA",
	"items":           "STAVKE",
	"billing":         "VRSTA DOKUMENTA",
	"finishing":       "DORADA",
	"parcels":         "PAKETI",
	"delivery":        "NAČIN ISPORUKE",
	"note":            "NAPOMENA",
	"shippingAddress": "ADRESA ZA DOSTAVU",
}

func buildPrintGrid(layout *domain.PrintLayout) []PrintGridBlock {
	if layout == nil {
		return nil
	}
	grid := make([]PrintGridBlock, 0, len(layout.Blocks))
	for _, b := range layout.Blocks {
		grid = append(grid, PrintGridBlock{ID: b.ID, Column: b.X + 1, Row: b.Y + 1, W: b.W, H: b.H, Title: printBlockTitles[b.ID]})
	}
	return grid
}

func uppercaseLine(value *string) string {
	if value == nil {
		return ""
	}
	trimmed := strings.TrimSpace(*value)
	return strings.ToUpper(trimmed)
}

// typedLine is a free-text value as the operator typed it, trimmed. Only the
// client block is still forced to capitals; everything else keeps its case.
func typedLine(value *string) string {
	if value == nil {
		return ""
	}
	return strings.TrimSpace(*value)
}

// richLines renders free text line by line, with **bold** spans in <strong>.
// Blank lines are dropped.
func richLines(text string) []template.HTML {
	var raw []string
	for _, line := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
		if line = strings.TrimSpace(line); line != "" {
			raw = append(raw, line)
		}
	}
	lines := make([]template.HTML, 0, len(raw))
	for _, line := range richtext.BalanceLines(raw) {
		lines = append(lines, richtext.HTML(line))
	}
	return lines
}

func derefString(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

func uppercaseString(value string) string {
	trimmed := strings.TrimSpace(value)
	return strings.ToUpper(trimmed)
}

// formatAmount renders a monetary amount with thousands dots and up to two
// decimals, no currency suffix: 15000 -> "15.000", 15000.5 -> "15.000,5".
func formatAmount(p float64) string {
	intPart := int64(p)
	fracPart := p - float64(intPart)
	intStr := formatIntegerWithDots(intPart)

	if fracPart < 0.01 {
		return intStr
	}

	fracStr := fmt.Sprintf("%.2f", fracPart)
	fracStr = strings.TrimPrefix(fracStr, "0.")
	fracStr = strings.TrimSuffix(fracStr, "0")

	return intStr + "," + fracStr
}

// formatQuantity renders a line-item quantity. Whole numbers print without a
// decimal part (e.g. "100"); fractional quantities used for area/length-based
// services print with a comma decimal separator and no trailing zeros
// (e.g. 1.5 → "1,5"). Up to three decimals are kept.
func formatQuantity(q float64) string {
	rounded := math.Round(q*1000) / 1000
	intPart := int64(rounded)
	fracPart := rounded - float64(intPart)
	intStr := formatIntegerWithDots(intPart)

	if fracPart < 0.0005 {
		return intStr
	}

	fracStr := fmt.Sprintf("%.3f", fracPart)
	fracStr = strings.TrimPrefix(fracStr, "0.")
	fracStr = strings.TrimRight(fracStr, "0")

	return intStr + "," + fracStr
}

func formatPrintPrice(price *float64) string {
	if price == nil {
		return ""
	}
	return formatAmount(*price) + " DINARA"
}

func formatIntegerWithDots(n int64) string {
	sign := ""
	if n < 0 {
		sign = "-"
		n = -n
	}

	str := strconv.FormatInt(n, 10)
	out := make([]byte, len(str)+(len(str)-1)/3)

	for i, j := len(str)-1, len(out)-1; i >= 0; i, j = i-1, j-1 {
		out[j] = str[i]
		if (len(str)-1-i)%3 == 2 && i > 0 {
			j--
			out[j] = '.'
		}
	}
	return sign + string(out)
}

func formatWorkOrderDate(dateStr string) string {
	parts := strings.Split(dateStr, "-")
	if len(parts) != 3 {
		return dateStr
	}
	return fmt.Sprintf("%s.%s.%s", parts[2], parts[1], parts[0])
}

func formatOptionalDate(value *string) string {
	if value == nil || *value == "" {
		return "/"
	}
	return formatWorkOrderDate(*value) + "."
}

// PrintContext carries the per-order lookups the nalog needs beyond the order
// itself and the shop settings: the client's registry address and firm
// identifiers (PIB / matični broj), and the shop's admin-managed picklist
// values. The picklists matter because an administrator may add options beyond
// the built-in ones (e.g. an extra document type); without them the printout
// would silently omit every custom option.
type PrintContext struct {
	LocationAddress *string
	Customer        *domain.Customer
	EnumValues      []domain.EnumValue
}

// customEnumRows returns the admin-added (non built-in) values of one managed
// field as printable rows, ticked when they match the order's stored value.
// Built-in values are excluded: those already have hand-placed rows on the
// nalog, so the customs are appended after them and the familiar sheet layout
// stays put.
func customEnumRows(values []domain.EnumValue, field domain.EnumField, selected *string) []PrintCheckRow {
	rows := make([]PrintCheckRow, 0, len(values))
	for _, value := range values {
		if value.Field != field || value.IsBuiltin {
			continue
		}
		label := strings.TrimSpace(value.Label)
		if label == "" {
			label = value.Value
		}
		rows = append(rows, PrintCheckRow{
			Label:   uppercaseString(label),
			Checked: selected != nil && *selected == value.Value,
		})
	}
	return rows
}

func getPrintDeliveryRows(shipping domain.Shipping, enumValues []domain.EnumValue) []PrintCheckRow {
	method := shipping.DeliveryMethod
	postage := shipping.PostagePaymentType

	rows := []struct {
		label   string
		checked bool
	}{
		{label: "VOZI SE", checked: shipping.DrivesOut},
		{label: "LIČNO", checked: method != nil && *method == domain.DeliveryMethodPickup},
		{label: "POST EXPRES", checked: method != nil && *method == domain.DeliveryMethodPostExpress},
		{label: "CITY EXPRES", checked: method != nil && *method == domain.DeliveryMethodCityExpress},
		{label: "POŠTARINA POUZEĆEM", checked: postage != nil && *postage == domain.PostagePaymentTypeCOD},
		{label: "POŠTARINA NA NAŠ RAČUN", checked: postage != nil && *postage == domain.PostagePaymentTypeOurAccount},
		{label: "AVANS POŠTARINA", checked: postage != nil && *postage == domain.PostagePaymentTypeAdvance},
		{label: "POŠTARINA SE NAPLAĆUJE PREKO FAKTURE", checked: postage != nil && *postage == domain.PostagePaymentTypeViaInvoice},
		{label: "ČEKA SE UPLATA", checked: shipping.WaitForPayment},
		{label: "IZLAZAK NA TEREN", checked: method != nil && *method == domain.DeliveryMethodFieldVisit},
	}

	res := make([]PrintCheckRow, len(rows))
	for i, r := range rows {
		res[i] = PrintCheckRow{
			Label:   r.label,
			Checked: r.checked,
		}
	}
	// Admin-added delivery and postage options print after the built-in rows.
	res = append(res, customEnumRows(enumValues, domain.EnumFieldDeliveryMethod, (*string)(method))...)
	res = append(res, customEnumRows(enumValues, domain.EnumFieldPostagePaymentType, (*string)(postage))...)
	return res
}

// resolveBillingDocumentType returns the document type (tip dokumenta) to tick on
// the printout: the order's own choice, falling back to the shop default for
// legacy/imported orders that never stored one.
func resolveBillingDocumentType(order domain.WorkOrder, defaults domain.BillingDefaults) *domain.BillingDocumentType {
	if order.BillingDocumentType != nil {
		return order.BillingDocumentType
	}
	docType := defaults.DocumentType
	return &docType
}

// getPrintBillingRows builds the document box: the three built-in document-type
// rows in their established order, then any document type the shop added in
// Settings, and finally PLAĆENO. The paid row is deliberately last and
// independent — it ticks alongside whichever document type is selected, since a
// proforma or otkup can be paid just as an invoice can.
func getPrintBillingRows(
	billingDocType *domain.BillingDocumentType,
	enumValues []domain.EnumValue,
	isPaid bool,
) []PrintCheckRow {
	rows := []struct {
		label  string
		method domain.BillingDocumentType
	}{
		{label: "FAKTURA", method: domain.BillingDocumentTypeInvoice},
		{label: "OTKUP", method: domain.BillingDocumentTypeCashCollection},
		{label: "PROFAKTURA", method: domain.BillingDocumentTypeProforma},
	}

	res := make([]PrintCheckRow, len(rows))
	for i, r := range rows {
		checked := false
		if billingDocType != nil && *billingDocType == r.method {
			checked = true
		}
		res[i] = PrintCheckRow{
			Label:   r.label,
			Checked: checked,
		}
	}
	res = append(res, customEnumRows(enumValues, domain.EnumFieldBillingDocumentType, (*string)(billingDocType))...)
	return append(res, PrintCheckRow{Label: "PLAĆENO", Checked: isPaid})
}

func jobDetailsHasContent(details *domain.JobDetails) bool {
	if details == nil {
		return false
	}
	if details.ProductCode != nil && strings.TrimSpace(*details.ProductCode) != "" {
		return true
	}
	if details.PaperWeightGsm != nil {
		return true
	}
	if details.Dimensions != nil && strings.TrimSpace(*details.Dimensions) != "" {
		return true
	}
	if details.Quantity != nil {
		return true
	}
	// The finishing note is not part of the description: it prints in its own
	// DORADA box (buildPrintFinishingLines).
	return false
}

// buildPrintFinishingLines returns the "DORADA" box lines: the order's
// finishing note as typed.
func buildPrintFinishingLines(order domain.WorkOrder) []template.HTML {
	if order.JobDetails == nil {
		return nil
	}
	return richLines(typedLine(order.JobDetails.FinishingNote))
}

// buildPrintDescriptionLines returns the "opis posla" (job description) lines
// only: the structured job details when present, otherwise the free-text
// description. Line items (stavke) are produced separately by
// buildPrintItemLines so the two render in distinct panels. A description
// typed as a product list or across several lines prints one entry per line.
// Falls back to a placeholder when there is nothing to show.
func buildPrintDescriptionLines(order domain.WorkOrder) []template.HTML {
	var detailLines []template.HTML

	if jobDetailsHasContent(order.JobDetails) {
		pCode := typedLine(order.JobDetails.ProductCode)
		pWeight := ""
		if order.JobDetails.PaperWeightGsm != nil {
			pWeight = fmt.Sprintf("%dG", *order.JobDetails.PaperWeightGsm)
		}
		dims := typedLine(order.JobDetails.Dimensions)
		qty := ""
		if order.JobDetails.Quantity != nil {
			qty = fmt.Sprintf("%dKOM", *order.JobDetails.Quantity)
		}

		raw := []string{pCode, pWeight, dims, qty}
		for _, l := range raw {
			if l != "" {
				detailLines = append(detailLines, template.HTML(template.HTMLEscapeString(l)))
			}
		}
	}

	if len(detailLines) > 0 {
		return detailLines
	}
	var entries []string
	for _, entry := range splitDescriptionEntries(order.JobDescription) {
		if line := strings.TrimSpace(entry); line != "" {
			entries = append(entries, line)
		}
	}
	if len(entries) == 0 {
		return []template.HTML{"OPIS POSLA NIJE UNET"}
	}
	descLines := make([]template.HTML, 0, len(entries))
	for _, line := range richtext.BalanceLines(entries) {
		descLines = append(descLines, richtext.HTML(line))
	}
	return descLines
}

// buildPrintItemRows returns the "stavke" (line items) as table rows: name plus
// the selling price, quantity, and line-total columns. Every role's printout
// carries the selling price — the shop floor has to know what the customer is
// charged — while cost/margin is stripped upstream and never reaches this sheet.
// A line with no price yet leaves both money columns empty rather than printing
// a "0". The grand total is rendered separately (pinned to the bottom of the job
// panel as "UKUPNA CENA"), not mixed in here.
func buildPrintItemRows(order domain.WorkOrder) []PrintItemRow {
	var rows []PrintItemRow
	for _, item := range order.InvoiceDraft.LineItems {
		name := strings.TrimSpace(item.Description)
		if name == "" {
			continue
		}
		unit := uppercaseString(string(item.Unit))
		quantity := ""
		if item.Quantity > 0 {
			if unit != "" {
				quantity = formatQuantity(item.Quantity) + " " + unit
			} else {
				quantity = formatQuantity(item.Quantity)
			}
		}
		unitPrice := ""
		total := ""
		if item.UnitPrice > 0 {
			unitPrice = formatAmount(item.UnitPrice)
			if item.Quantity > 0 {
				total = formatAmount(item.Quantity * item.UnitPrice)
			}
		}
		rows = append(rows, PrintItemRow{
			Name:      name,
			UnitPrice: unitPrice,
			Quantity:  quantity,
			Total:     total,
		})
	}
	return rows
}

func buildPrintNoteLines(order domain.WorkOrder) []template.HTML {
	lines := richLines(typedLine(order.Note))

	for _, note := range order.CustomerNotes {
		lines = append(lines, richLines(note.Body)...)
	}

	if order.BillingDocumentNumber != nil && *order.BillingDocumentNumber != "" {
		lines = append(lines, template.HTML(template.HTMLEscapeString("BROJ DOKUMENTA: "+*order.BillingDocumentNumber)))
	}

	return lines
}

const htmlTemplateStr = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Radni nalog {{.OrderNumber}}</title>
  <style>
    @page {
      size: A4;
      /* Roomy top margin (white space above the title) and a small bottom margin
         so the content sits lower on the page and reaches near the bottom. */
      margin: 20mm 8mm 2mm;
    }

    html,
    body {
      min-height: 0 !important;
      background: #fff !important;
      color: #000 !important;
      margin: 0 !important;
      padding: 0 !important;
      box-sizing: border-box;
      -webkit-print-color-adjust: economy;
      print-color-adjust: economy;
    }

    .work-order-print-sheet {
      display: flex !important;
      flex-direction: column;
      box-sizing: border-box;
      width: 194mm;
      height: 275mm;
      max-height: 275mm;
      margin: 0 auto;
      overflow: hidden;
      page-break-after: avoid;
      page-break-inside: avoid;
      break-inside: avoid;
      background: #fff !important;
      color: #000 !important;
      font-family: Arial, Helvetica, sans-serif;
      line-height: 1.12;
    }

    .work-order-print-sheet *,
    .work-order-print-sheet *::before,
    .work-order-print-sheet *::after {
      box-sizing: border-box;
      background-color: #fff !important;
      color: #000 !important;
      border-color: #000 !important;
    }

    .work-order-print-title {
      position: relative;
      margin: 0;
      flex: 0 0 auto;
      border-bottom: 2px solid #000;
      padding: 0 0 2mm;
      text-align: center;
      font-size: 28px;
      font-weight: 800;
      letter-spacing: 0;
    }

    .work-order-print-number {
      position: absolute;
      top: 0;
      right: 0;
      border: 1px solid #000;
      padding: 1mm 2.5mm;
      font-size: 16px;
      font-weight: 700;
      letter-spacing: 0;
      white-space: nowrap;
    }

    /* The lower area of the nalog: a left stack (stavke, billing, notes) beside
       the delivery checklist, which sits bottom-aligned in its right column. The
       KLIJENT/dates row and OPIS POSLA render full width above this. */
    .work-order-print-body {
      display: flex;
      align-items: stretch;
      flex: 1 1 auto;
      min-height: 0;
      border-bottom: 2px solid #000;
    }

    .work-order-print-left-stack {
      display: flex;
      flex: 1 1 auto;
      min-width: 0;
      min-height: 0;
      flex-direction: column;
    }

    .work-order-print-top-grid {
      display: grid;
      grid-template-columns: 1fr 45mm;
      flex: 0 0 auto;
      border-bottom: 1px solid #000;
    }

    .work-order-print-client-box,
    .work-order-print-issue-box {
      min-height: 20mm;
    }

    .work-order-print-client-box {
      border-right: 1px solid #000;
    }

    .work-order-print-label {
      font-size: 10px;
      font-weight: 500;
      letter-spacing: 0;
    }

    .work-order-print-client-box .work-order-print-label {
      padding: 2mm 3mm 0;
    }

    .work-order-print-client-name {
      padding: 2mm 3mm 0;
      font-size: 22px;
      font-weight: 800;
      line-height: 1.1;
      overflow-wrap: anywhere;
    }

    .work-order-print-client-address {
      padding: 0.5mm 3mm 3mm;
      font-size: 12px;
      font-weight: 500;
      line-height: 1.15;
      overflow-wrap: anywhere;
    }

    .work-order-print-client-ids {
      display: flex;
      gap: 4mm;
      padding: 0 3mm 3mm;
      font-size: 11px;
      font-weight: 500;
      line-height: 1.15;
      overflow-wrap: anywhere;
    }

    /* With the firm identifiers below it, the address stops carrying the box's
       bottom padding so address and PIB/MB read as one block. */
    .work-order-print-client-address:has(+ .work-order-print-client-ids) {
      padding-bottom: 0.5mm;
    }

    .work-order-print-issue-box {
      display: flex;
      flex-direction: column;
    }

    .work-order-print-issue-cell {
      flex: 1 1 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 1.5mm;
      padding: 2mm 0;
      text-align: center;
    }

    .work-order-print-issue-cell + .work-order-print-issue-cell {
      border-top: 1px solid #000;
    }

    .work-order-print-date {
      font-size: 20px;
      font-weight: 700;
      letter-spacing: 0;
    }

    /* Opis posla renders full width above the two-column lower area. It sizes to
       its content, capped by max-height; the auto-fit script shrinks the text to
       fit that cap when the description is long. */
    .work-order-print-job-description {
      display: flex;
      flex: 0 0 auto;
      max-height: 48mm;
      flex-direction: column;
      overflow: hidden;
      border-bottom: 2px solid #000;
      padding: 2mm 4mm 3mm;
    }

    .work-order-print-description-lines {
      font-size: 20px;
      font-weight: 400;
      line-height: 1.22;
      overflow-wrap: anywhere;
    }

    /* A product list typed into the opis posla is set in columns (count set
       inline) with a bullet per entry, so it fits the panel at a legible size. */
    .work-order-print-description-columns {
      column-gap: 6mm;
    }

    .work-order-print-description-columns > div {
      break-inside: avoid;
      padding-left: 0.9em;
      text-indent: -0.9em;
    }

    .work-order-print-description-columns > div::before {
      content: "• ";
    }

    .work-order-print-job-items {
      display: flex;
      flex: 1 1 auto;
      min-height: 0;
      flex-direction: column;
      padding: 2mm 4mm 3mm;
    }

    /* Panel corner labels: OPIS POSLA and STAVKE, both top-left, with a gap below
       so the content does not crowd the label. */
    .work-order-print-panel-header {
      display: flex;
      margin-bottom: 2.5mm;
    }

    .work-order-print-panel-header-left {
      justify-content: flex-start;
    }

    .work-order-print-panel-label {
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0;
    }

    .work-order-print-job-lines {
      font-size: 19px;
      font-weight: 400;
      line-height: 1.22;
      overflow-wrap: anywhere;
    }

    /* Stavke render as a table: an enumerated name column plus selling price,
       quantity, and line-total columns. Fixed layout keeps the columns from
       collapsing; collapsed borders keep the row separators aligned. */
    .work-order-print-items-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
    }

    /* Row padding is relative to the font so it shrinks with the auto-fit
       script; a fixed padding kept long lists overflowing even at the floor. */
    .work-order-print-items-table th,
    .work-order-print-items-table td {
      padding: 0.28em 0;
      vertical-align: baseline;
    }

    /* Separators run between rows only (header underline + a rule above each
       item), so the last item has no trailing line doubling with the total's
       border. */
    .work-order-print-items-table tbody td {
      border-top: 1px solid #000;
    }

    /* Column header row: small labels so it does not eat the item rows' height. */
    .work-order-print-items-table thead th {
      padding-top: 0;
      border-bottom: 1px solid #000;
      font-size: 11px;
      font-weight: 500;
      text-align: right;
      white-space: nowrap;
    }

    .work-order-print-items-table thead th.work-order-print-col-name {
      text-align: left;
    }

    /* The name column keeps the remaining width (no explicit width in a fixed
       table = leftover space) and wraps long names. */
    .work-order-print-col-name {
      text-align: left;
      overflow-wrap: anywhere;
    }

    /* Numeric columns: fixed width, right-aligned, with a left gutter so figures
       never touch the previous column. Scoped under the table so this padding
       wins over the shared cell-padding shorthand above. */
    .work-order-print-items-table .work-order-print-col-num {
      width: 25mm;
      padding-left: 3mm;
      text-align: right;
      white-space: nowrap;
    }

    .work-order-print-item-number {
      font-weight: 700;
    }

    .work-order-print-item-text {
      padding-left: 1.5mm;
    }

    .work-order-print-job-footer {
      margin-top: auto;
    }

    .work-order-print-contact {
      font-size: 20px;
      font-weight: 800;
      line-height: 1.1;
      overflow-wrap: anywhere;
    }

    .work-order-print-total {
      margin-top: 3mm;
      border-top: 2px solid #000;
      padding-top: 2mm;
      font-size: 22px;
      font-weight: 800;
      letter-spacing: 0;
      overflow-wrap: anywhere;
    }

    /* The delivery checklist keeps its right-hand column; the DORADA box above
       it takes the free height, which pins the rows to the bottom. Packing from
       the top (no flex-end) keeps any overflow at the bottom edge, where the
       fit script can measure it and shrink the list. */
    .work-order-print-delivery-box {
      display: flex;
      flex: 0 0 55mm;
      min-height: 0;
      min-width: 0;
      flex-direction: column;
      border-left: 1px solid #000;
    }

    /* The checklist rows share one font size (set on this wrapper) and are sized
       in em of it, so the fit script can shrink a long list as a whole. Rows keep
       the height their label needs: a three-line label is never squeezed. */
    .work-order-print-check-rows {
      flex: 0 0 auto;
      font-size: 15px;
    }

    .work-order-print-check-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 10mm;
      align-items: center;
      width: 100%;
      min-height: 2.15em;
      border-bottom: 1px solid #000;
      padding: 0.15em 0 0.15em 2mm;
      font-size: 1em;
      font-weight: 500;
      line-height: 1.05;
      overflow-wrap: anywhere;
    }

    /* The box is about 1.5 times the row's font. Its tick is drawn, not typed:
       a letter sits where the font's rounded metrics put it, which in a long
       list shrunk to fit is against the top of the box. */
    .work-order-print-checkbox {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 1.3em;
      height: 1.3em;
      margin: 0 auto;
      border: 1px solid #000;
      font-size: 1.16em;
    }

    .work-order-print-cross {
      display: block;
      flex: 0 0 auto;
      width: 0.8em;
      height: 0.8em;
      overflow: visible;
      fill: none;
      stroke: #000;
      stroke-width: 1.7;
    }

    .work-order-print-billing-box {
      display: grid;
      grid-template-columns: 50mm auto;
      align-content: center;
      justify-content: start;
      flex: 0 0 auto;
      min-height: 19mm;
      border-top: 2px solid #000;
      padding: 2mm 2mm 2mm 5mm;
    }

    .work-order-print-billing-row {
      display: contents;
      font-size: 18px;
      font-weight: 800;
      line-height: 1.25;
    }

    .work-order-print-billing-row > span:first-child {
      display: flex;
      align-items: center;
    }

    /* The box of a document type: a small square like the delivery list's, not a
       box as wide as a line. */
    .work-order-print-mark {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 5.5mm;
      height: 5.5mm;
      margin: 0.5mm 0;
      border: 1px solid #000;
      font-size: 16px;
    }

    .work-order-print-notes-row {
      display: grid;
      grid-template-columns: 78mm 1fr;
      flex: 0 0 auto;
      min-height: 24mm;
      border-top: 2px solid #000;
    }

    /* The napomena box always renders; when the shipping address beside it is
       switched off, it takes the full row width and drops its divider. */
    .work-order-print-notes-row-solo {
      grid-template-columns: 1fr;
    }

    .work-order-print-notes-row-solo .work-order-print-note-box {
      border-right: 0;
    }

    .work-order-print-note-box,
    .work-order-print-address-box {
      padding: 2mm 3mm;
    }

    .work-order-print-note-box {
      border-right: 1px solid #000;
    }

    .work-order-print-note-lines,
    .work-order-print-address {
      margin-top: 2mm;
      font-size: 17px;
      font-weight: 400;
      line-height: 1.2;
      overflow-wrap: anywhere;
    }

    /* The PAKETI box sits in the otherwise empty top of the delivery column. */
    .work-order-print-parcels {
      padding: 2mm 3mm;
      font-size: 14px;
      font-weight: 800;
      line-height: 1.35;
      border-bottom: 1px solid #000;
      overflow-wrap: anywhere;
    }

    .work-order-print-address-box .work-order-print-parcels {
      margin-top: 2mm;
      padding: 0;
      border-bottom: 0;
    }

    .work-order-print-parcels-count {
      margin-top: 1mm;
      font-size: 18px;
    }

    .work-order-print-parcels-list {
      margin: 1mm 0;
    }

    .work-order-print-parcels-summary {
      margin-top: 1mm;
    }

    /* Nothing entered: room to write the count and weights in by pen. */
    .work-order-print-parcels-blank {
      line-height: 2.1;
    }

    /* The DORADA box fills the free top of the delivery column, under PAKETI. Its
       text shrinks to fit (auto-fit script), like opis posla and stavke. */
    .work-order-print-finishing {
      display: flex;
      flex: 1 1 auto;
      min-height: 12mm;
      flex-direction: column;
      overflow: hidden;
      border-bottom: 1px solid #000;
      padding: 2mm 3mm;
    }

    /* With the delivery column switched off it is a row of the left stack, shown
       only when there is something to finish. */
    .work-order-print-finishing-solo {
      flex: 0 0 auto;
      max-height: 30mm;
      border-top: 2px solid #000;
      border-bottom: 0;
    }

    .work-order-print-finishing-lines {
      margin-top: 1.5mm;
      font-size: 16px;
      font-weight: 400;
      line-height: 1.2;
      overflow-wrap: anywhere;
    }

    /* Text prints as typed; bold is whatever the operator marked. */
    .work-order-print-sheet strong {
      font-weight: 800;
    }

    .work-order-print-signatures {
      display: grid;
      grid-template-columns: 1fr 1fr;
      flex: 0 0 auto;
      gap: 24mm;
      padding: 3mm 3mm 0;
    }

    /* A single merged signatory field, pinned to the bottom-right column. */
    .work-order-print-signatures > div {
      grid-column: 2;
    }

    .work-order-print-align-right {
      text-align: right;
    }

    /* Stavke that do not fit the one-page sheet even at the smallest font move
       to this continuation page (filled by the script below); page 1 says how
       many moved. It flows freely, so a very long list spans further pages with
       the column headers repeated. */
    .work-order-print-items-continued {
      flex: 0 0 auto;
      margin-top: 1.5mm;
      font-size: 13px;
      font-weight: 700;
    }

    .work-order-print-continuation {
      width: 194mm;
      margin: 0 auto;
      break-before: page;
      page-break-before: always;
      font-family: Arial, Helvetica, sans-serif;
      line-height: 1.12;
    }

    .work-order-print-continuation[hidden] {
      display: none;
    }

    /* On screen (the in-app preview) there is no page break, so a grey band
       marks where the first sheet ends and the continuation page starts. */
    @media screen {
      .work-order-print-continuation {
        margin-top: 6mm;
        border-top: 8mm solid #e4e0d8;
        padding-top: 8mm;
      }
    }

    .work-order-print-continuation-title {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 4mm;
      margin-bottom: 3mm;
      border-bottom: 2px solid #000;
      padding-bottom: 2mm;
      font-size: 20px;
      font-weight: 800;
    }

    .work-order-print-continuation-client {
      margin-bottom: 4mm;
      font-size: 14px;
      font-weight: 700;
      overflow-wrap: anywhere;
    }

    .work-order-print-continuation .work-order-print-items-table tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .work-order-print-signature-value {
      min-height: 10mm;
      border-bottom: 1px solid #000;
      padding-top: 2mm;
      text-align: center;
      font-size: 18px;
      font-style: italic;
      line-height: 1;
    }

    /* print-grid:start */
    /* The sheet drawn from an organization's own layout (D-031): one bordered
       box per block on a 12 x 24 grid. This section is kept identical in
       apps/web/src/assets/main.css and iris-api/internal/reports/work_order_pdf.go
       (print-grid-css.test.ts compares them). Sizes inside a block are in em of
       its [data-print-fit] element, so shrinking that one font size compresses
       the whole block. */
    .work-order-print-sheet-grid .work-order-print-title {
      border-bottom: 0;
    }

    .work-order-print-grid {
      display: grid;
      grid-template-columns: repeat(12, minmax(0, 1fr));
      grid-template-rows: repeat(24, minmax(0, 1fr));
      flex: 1 1 auto;
      min-height: 0;
      padding: 0 1px 1px 0;
    }

    /* Neighbors share one line: each block overlaps the next by its border. */
    .work-order-print-block {
      position: relative;
      display: flex;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
      margin: 0 -1px -1px 0;
      overflow: hidden;
      border: 1px solid #000;
      padding: 1.5mm 2.5mm;
    }

    .work-order-print-block > .work-order-print-label {
      flex: 0 0 auto;
      margin-bottom: 1mm;
    }

    .work-order-print-block-content {
      min-width: 0;
      font-weight: 400;
      line-height: 1.2;
      overflow-wrap: anywhere;
    }

    .work-order-print-block-client .work-order-print-block-content {
      font-size: 22px;
    }

    .work-order-print-block .work-order-print-client-name {
      padding: 0;
      font-size: 1em;
    }

    .work-order-print-block .work-order-print-client-address {
      padding: 0.5mm 0 0;
      font-size: 0.55em;
    }

    .work-order-print-block .work-order-print-client-ids {
      padding: 0.5mm 0 0;
      font-size: 0.5em;
    }

    .work-order-print-block-issueDate,
    .work-order-print-block-completionDate {
      align-items: center;
      justify-content: center;
      gap: 0.5mm;
      padding: 0.5mm 1mm;
      text-align: center;
    }

    .work-order-print-block-issueDate > .work-order-print-label,
    .work-order-print-block-completionDate > .work-order-print-label {
      margin-bottom: 0;
    }

    .work-order-print-block-description .work-order-print-block-content {
      font-size: 20px;
      line-height: 1.22;
    }

    .work-order-print-block-items {
      padding: 2mm 4mm;
    }

    .work-order-print-block-billing .work-order-print-block-content {
      display: grid;
      flex: 1 1 auto;
      grid-template-columns: auto auto;
      align-content: center;
      justify-content: start;
      column-gap: 5mm;
      font-size: 18px;
    }

    .work-order-print-block .work-order-print-billing-row {
      font-size: 1em;
    }

    .work-order-print-block .work-order-print-mark {
      width: 1.3em;
      height: 1.3em;
      margin: 0.1em 0;
      font-size: 1em;
    }

    .work-order-print-block-finishing .work-order-print-block-content {
      font-size: 16px;
    }

    .work-order-print-block-parcels .work-order-print-block-content {
      font-size: 14px;
    }

    .work-order-print-block .work-order-print-parcels {
      border-bottom: 0;
      padding: 0;
      font-size: 1em;
    }

    .work-order-print-block .work-order-print-parcels-count {
      font-size: 1.3em;
    }

    .work-order-print-block-delivery {
      padding: 0;
    }

    .work-order-print-block-delivery .work-order-print-block-content {
      display: flex;
      flex: 1 1 auto;
      flex-direction: column;
      font-size: 15px;
    }

    /* Rows share the spare height but never shrink below their label, so a
       list that is too long overflows the block and the fit pass shrinks it. */
    .work-order-print-block .work-order-print-check-row {
      flex: 1 0 auto;
      min-height: 1.7em;
      font-size: 1em;
    }

    .work-order-print-block .work-order-print-check-row:last-child {
      border-bottom: 0;
    }

    .work-order-print-block-note .work-order-print-block-content,
    .work-order-print-block-shippingAddress .work-order-print-block-content {
      font-size: 17px;
    }

    .work-order-print-block-signature {
      align-items: flex-end;
    }

    /* Pinned to the bottom by an auto margin, not flex-end: content too tall for
       the block then overflows downwards, where the fit pass measures it. */
    .work-order-print-signature {
      width: 50%;
      margin-top: auto;
    }

    .work-order-print-block .work-order-print-signature-value {
      min-height: 1.6em;
      padding-top: 0.3em;
    }

    /* Content that does not fit its block even at the smallest font: the block
       keeps what fits and says that the rest is on the next page. */
    .work-order-print-more {
      flex: 0 0 auto;
      margin-top: auto;
      padding: 0.5mm 1mm 0;
      font-size: 9px;
      font-weight: 700;
      line-height: 1.1;
      text-align: right;
      overflow-wrap: anywhere;
    }

    /* The web sheet cannot cut its content back (React owns it), so its marker
       lies over the block's last line instead of following the text. */
    .work-order-print-more-overlay {
      display: none;
      position: absolute;
      right: 0;
      bottom: 0;
      left: 0;
      margin: 0;
      padding: 0.5mm 2.5mm 1mm;
      background: #fff;
    }

    .work-order-print-block[data-overflow] > .work-order-print-more-overlay {
      display: block;
    }

    /* A block whose content did not fit (D-031): its heading, then the block
       drawn again at its natural height with everything in it. */
    .work-order-print-continuation-section {
      margin-bottom: 5mm;
    }

    .work-order-print-continuation-section * {
      box-sizing: border-box;
    }

    .work-order-print-continuation-heading {
      margin-bottom: 1.5mm;
      font-size: 13px;
      font-weight: 800;
      break-after: avoid;
      page-break-after: avoid;
    }

    .work-order-print-continuation-section .work-order-print-block {
      margin: 0;
      overflow: visible;
    }

    .work-order-print-continuation-section .work-order-print-label {
      display: none;
    }

    .work-order-print-continuation-section .work-order-print-block-billing,
    .work-order-print-continuation-section .work-order-print-block-delivery,
    .work-order-print-continuation-section .work-order-print-block-parcels {
      max-width: 90mm;
    }
    /* print-grid:end */
  </style>
</head>
<body>
  <section class="work-order-print-sheet{{if .Grid}} work-order-print-sheet-grid{{end}}">
    <h1 class="work-order-print-title">RADNI NALOG{{if .OrderNumber}}<span class="work-order-print-number">{{.OrderNumber}}</span>{{end}}</h1>

    {{if .Grid}}
    <!-- The organization's own layout (D-031): one box per block on the grid. -->
    <div class="work-order-print-grid">
      {{range $b := .Grid}}
      <div class="work-order-print-block work-order-print-block-{{$b.ID}}" data-block="{{$b.ID}}" style="grid-column: {{$b.Column}} / span {{$b.W}}; grid-row: {{$b.Row}} / span {{$b.H}}"{{if $b.Title}} data-block-title="{{$b.Title}}"{{end}}>
        {{if eq $b.ID "client"}}{{template "block-client" $}}
        {{else if eq $b.ID "issueDate"}}{{template "block-issueDate" $}}
        {{else if eq $b.ID "completionDate"}}{{template "block-completionDate" $}}
        {{else if eq $b.ID "description"}}{{template "block-description" $}}
        {{else if eq $b.ID "items"}}{{template "block-items" $}}
        {{else if eq $b.ID "billing"}}{{template "block-billing" $}}
        {{else if eq $b.ID "finishing"}}{{template "block-finishing" $}}
        {{else if eq $b.ID "parcels"}}{{template "block-parcels" $}}
        {{else if eq $b.ID "delivery"}}{{template "block-delivery" $}}
        {{else if eq $b.ID "note"}}{{template "block-note" $}}
        {{else if eq $b.ID "shippingAddress"}}{{template "block-shippingAddress" $}}
        {{else if eq $b.ID "signature"}}{{template "block-signature" $}}
        {{end}}
      </div>
      {{end}}
    </div>
    {{else}}
    <!-- KLIJENT + dates and OPIS POSLA span the full sheet width, above the
         two-column lower area (stavke/billing/notes beside the checklist). -->
    <div class="work-order-print-top-grid">
      <div class="work-order-print-client-box">
        <div class="work-order-print-label">KLIJENT</div>
        <div class="work-order-print-client-name">{{.ClientName}}</div>
        {{if .ClientAddress}}<div class="work-order-print-client-address">{{.ClientAddress}}</div>{{end}}
        {{if or .ClientPib .ClientMb}}
          <div class="work-order-print-client-ids">
            {{if .ClientPib}}<span>PIB: {{.ClientPib}}</span>{{end}}
            {{if .ClientMb}}<span>MB: {{.ClientMb}}</span>{{end}}
          </div>
        {{end}}
      </div>
      <div class="work-order-print-issue-box">
        <div class="work-order-print-issue-cell">
          <div class="work-order-print-date">{{.IssueDate}}</div>
          <div class="work-order-print-label">DATUM IZDAVANJA</div>
        </div>
        <div class="work-order-print-issue-cell">
          <div class="work-order-print-date">{{.PlannedDate}}</div>
          <div class="work-order-print-label">ROK ZAVRŠETKA POSLA</div>
        </div>
      </div>
    </div>

    <div class="work-order-print-job-description">
      <div class="work-order-print-panel-header work-order-print-panel-header-left">
        <span class="work-order-print-panel-label">OPIS POSLA</span>
      </div>
      <div class="work-order-print-description-lines{{if gt .DescriptionColumns 1}} work-order-print-description-columns{{end}}"{{if gt .DescriptionColumns 1}} style="column-count: {{.DescriptionColumns}}"{{end}}>
        {{range .DescriptionLines}}
          <div>{{.}}</div>
        {{end}}
      </div>
    </div>

    <div class="work-order-print-body{{if not .ShowDelivery}} work-order-print-body-solo{{end}}">
      <div class="work-order-print-left-stack">
        <div class="work-order-print-job-items">
          <div class="work-order-print-panel-header work-order-print-panel-header-left">
            <span class="work-order-print-panel-label">STAVKE</span>
          </div>
          <div class="work-order-print-job-lines">
            <table class="work-order-print-items-table">
              <thead>
                <tr>
                  <th class="work-order-print-col-name">NAZIV</th>
                  {{range .ItemHeaders}}<th class="work-order-print-col-num">{{.}}</th>{{end}}
                </tr>
              </thead>
              <tbody>
                {{range $i, $row := .ItemLines}}
                  <tr>
                    <td class="work-order-print-col-name"><span class="work-order-print-item-number">{{inc $i}}.</span><span class="work-order-print-item-text">{{rich $row.Name}}</span></td>
                    {{range $row.Values}}<td class="work-order-print-col-num">{{.}}</td>{{end}}
                  </tr>
                {{end}}
              </tbody>
            </table>
          </div>
          <div class="work-order-print-job-footer">
            {{if .ContactPerson}}
              <div class="work-order-print-contact">{{.ContactPerson}}</div>
            {{end}}
            {{if .TotalPrice}}
              <div class="work-order-print-total">UKUPNA CENA: {{.TotalPrice}}</div>
            {{end}}
          </div>
        </div>

        {{if .ShowBilling}}
        <div class="work-order-print-billing-box">
          {{range .BillingRows}}
            <div class="work-order-print-billing-row">
              <span>{{.Label}}</span>
              <span class="work-order-print-mark">{{if .Checked}}{{template "cross"}}{{end}}</span>
            </div>
          {{end}}
        </div>
        {{end}}

        {{if and .FinishingLines (not .ShowDelivery)}}{{template "finishing" .}}{{end}}

        <div class="work-order-print-notes-row{{if not .ShowShippingAddress}} work-order-print-notes-row-solo{{end}}">
          <div class="work-order-print-note-box">
            <div class="work-order-print-label">NAPOMENA</div>
            <div class="work-order-print-note-lines">
              {{range .NoteLines}}
                <div>{{.}}</div>
              {{end}}
            </div>
          </div>
          {{if .ShowShippingAddress}}
          <div class="work-order-print-address-box">
            <div class="work-order-print-label">ADRESA ZA DOSTAVU:</div>
            {{if .ShippingAddress}}
              <div class="work-order-print-address">{{.ShippingAddress}}</div>
            {{end}}
            {{if and .Parcels (not .ShowDelivery)}}{{template "parcels" .Parcels}}{{end}}
          </div>
          {{end}}
        </div>
      </div>

      {{if .ShowDelivery}}
      <div class="work-order-print-delivery-box">
        {{if .Parcels}}{{template "parcels" .Parcels}}{{end}}
        {{template "finishing" .}}
        <div class="work-order-print-check-rows">
        {{range .DeliveryRows}}
          <div class="work-order-print-check-row">
            <span>{{.Label}}</span>
            <span class="work-order-print-checkbox">{{if .Checked}}{{template "cross"}}{{end}}</span>
          </div>
        {{end}}
        </div>
      </div>
      {{end}}
    </div>

    {{if .ShowSignatures}}
    <div class="work-order-print-signatures">
      <div>
        <div class="work-order-print-label work-order-print-align-right">IZDAO / IZVRŠILAC</div>
        <div class="work-order-print-signature-value">{{.ExecutedBy}}</div>
      </div>
    </div>
    {{end}}
    {{end}}
  </section>
  <section class="work-order-print-continuation" hidden>
    <div class="work-order-print-continuation-title">
      <span>RADNI NALOG {{.OrderNumber}}</span>
      <span>STAVKE (NASTAVAK)</span>
    </div>
    <div class="work-order-print-continuation-client">{{.ClientName}}</div>
    <div class="work-order-print-continuation-lines">
      <table class="work-order-print-items-table">
        <thead>
          <tr>
            <th class="work-order-print-col-name">NAZIV</th>
            {{range .ItemHeaders}}<th class="work-order-print-col-num">{{.}}</th>{{end}}
          </tr>
        </thead>
        <tbody></tbody>
      </table>
    </div>
  </section>
  <script>
    // Shrink the opis posla and stavke text until it fits its fixed-height panel.
    // Runs synchronously before the load event so chromedp captures the fitted
    // layout. Mirrors fitPanelFont in apps/web WorkOrderPrintSheet.tsx.
    (function () {
      var MIN = 9;
      // Font for both pages once the stavke are split: no longer squeezed to
      // the floor, since the rest has a page of its own.
      var SPLIT_FONT = 11;

      // When the stavke still overflow at the floor, move trailing rows to the
      // continuation page until the first sheet fits, leaving a note on the
      // first sheet saying how many moved.
      function splitItems() {
        var panel = document.querySelector('.work-order-print-block-items') ||
          document.querySelector('.work-order-print-job-items');
        var lines = panel && panel.querySelector('.work-order-print-job-lines');
        var body = lines && lines.querySelector('tbody');
        var cont = document.querySelector('.work-order-print-continuation');
        var contLines = cont && cont.querySelector('.work-order-print-continuation-lines');
        var contBody = cont && cont.querySelector('tbody');
        if (!panel || !body || !contBody) return;
        if (panel.scrollHeight <= panel.clientHeight) return;
        lines.style.fontSize = SPLIT_FONT + 'px';
        contLines.style.fontSize = SPLIT_FONT + 'px';
        var note = document.createElement('div');
        note.className = 'work-order-print-items-continued';
        lines.parentNode.insertBefore(note, lines.nextSibling);
        cont.hidden = false;
        var moved = 0;
        function label() {
          note.textContent = 'NASTAVAK NA SLEDEĆOJ STRANI: JOŠ ' + moved + ' ' +
            (moved % 10 === 1 && moved % 100 !== 11 ? 'STAVKA' :
              (moved % 10 >= 2 && moved % 10 <= 4 && (moved % 100 < 12 || moved % 100 > 14) ? 'STAVKE' : 'STAVKI')) + ' →';
        }
        label();
        while (body.rows.length > 1 && panel.scrollHeight > panel.clientHeight) {
          contBody.insertBefore(body.rows[body.rows.length - 1], contBody.firstChild);
          moved++;
          label();
        }
      }
      function fit(panelSelector, contentSelector) {
        var panel = document.querySelector(panelSelector);
        fitElement(panel, panel && panel.querySelector(contentSelector));
      }
      function fitElement(panel, content) {
        if (!panel || !content) return;
        content.style.fontSize = '';
        var size = parseFloat(getComputedStyle(content).fontSize);
        while (size > MIN && panel.scrollHeight > panel.clientHeight) {
          size -= 0.5;
          content.style.fontSize = size + 'px';
        }
      }
      var MORE = 'NASTAVAK NA SLEDEĆOJ STRANI →';
      function tooTall(block) {
        return block.scrollHeight > block.clientHeight;
      }
      // Whether an element holds text of its own, beside its child elements.
      function hasOwnText(el) {
        for (var node = el.firstChild; node; node = node.nextSibling) {
          if (node.nodeType === 3 && node.nodeValue.replace(/\s+/g, '') !== '') return true;
        }
        return false;
      }
      // The container whose children are the content's lines or rows: the
      // first one, going down, that is more than a wrapper around one element.
      function linesOf(content) {
        var el = content;
        while (el.children.length === 1 && !hasOwnText(el)) el = el.firstElementChild;
        return el;
      }
      function lastTextNode(root) {
        var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
        var last = null;
        while (walker.nextNode()) {
          if (walker.currentNode.nodeValue.replace(/\s+/g, '') !== '') last = walker.currentNode;
        }
        return last;
      }
      // Removes a node and every ancestor it leaves without text, up to root.
      function prune(node, root) {
        while (node && node !== root) {
          var parent = node.parentNode;
          parent.removeChild(node);
          if (parent === root || parent.textContent.replace(/\s+/g, '') !== '') return;
          node = parent;
        }
      }
      // Cuts the first-page block back until it fits again: whole trailing
      // lines or rows first, then the last one word by word.
      function trimToFit(block, content) {
        var lines = linesOf(content);
        // Children are only lines when no text runs between them. In a
        // sentence they are its bold words, and dropping those would leave
        // the sentence standing without them.
        while (!hasOwnText(lines) && tooTall(block) && lines.children.length > 1) {
          lines.removeChild(lines.lastElementChild);
        }
        // Every round either takes one text node out or ends with a fit, so
        // the number of text nodes bounds the loop.
        var rounds = document.createTreeWalker(content, NodeFilter.SHOW_TEXT, null);
        var guard = 2;
        while (rounds.nextNode()) guard++;
        for (; guard > 0 && tooTall(block); guard--) {
          var node = lastTextNode(content);
          if (!node) return;
          var text = node.nodeValue;
          node.nodeValue = '';
          if (tooTall(block)) {
            // Too tall even without this text: it goes, the one before is next.
            prune(node, content);
            continue;
          }
          var low = 0;
          var high = text.length;
          while (low < high) {
            var middle = (low + high + 1) >> 1;
            node.nodeValue = text.slice(0, middle) + '…';
            if (tooTall(block)) high = middle - 1; else low = middle;
          }
          var cut = low < text.length ? text.lastIndexOf(' ', low) : low;
          var kept = text.slice(0, Math.max(cut, 0)).replace(/\s+$/, '');
          if (kept === '') {
            node.nodeValue = '';
            prune(node, content);
          } else {
            node.nodeValue = kept + '…';
          }
        }
      }
      // A block that is still too tall at the smallest font: its whole content
      // goes to the continuation page, and the block keeps what fits plus a
      // marker. Returns that page's section, or null when the block fits.
      function continueBlock(block) {
        var content = block.querySelector('[data-print-fit]');
        var title = block.getAttribute('data-block-title');
        if (!content || !title || !tooTall(block)) return null;
        var whole = content.cloneNode(true);
        whole.style.fontSize = '';
        whole.removeAttribute('data-print-fit');
        var box = document.createElement('div');
        box.className = 'work-order-print-block work-order-print-block-' + block.getAttribute('data-block');
        box.appendChild(whole);
        var section = newSection(block.getAttribute('data-block'), title);
        section.appendChild(box);
        block.setAttribute('data-overflow', '');
        var more = document.createElement('div');
        more.className = 'work-order-print-more';
        more.textContent = MORE;
        block.appendChild(more);
        trimToFit(block, content);
        return section;
      }
      function newSection(id, title) {
        var section = document.createElement('div');
        section.className = 'work-order-print-continuation-section';
        section.setAttribute('data-block', id);
        var heading = document.createElement('div');
        heading.className = 'work-order-print-continuation-heading';
        heading.textContent = title;
        section.appendChild(heading);
        return section;
      }
      var blocks = document.querySelectorAll('.work-order-print-grid > .work-order-print-block');
      var sections = {};
      if (blocks.length) {
        // An organization's own layout: every block shrinks its marked content
        // to its fixed box. Mirrors the grid branch of WorkOrderPrintSheet.tsx.
        for (var b = 0; b < blocks.length; b++) {
          fitElement(blocks[b], blocks[b].querySelector('[data-print-fit]'));
        }
        // What still does not fit continues on the next page (Stavke below).
        for (var c = 0; c < blocks.length; c++) {
          if (blocks[c].getAttribute('data-block') === 'items') continue;
          var section = continueBlock(blocks[c]);
          if (section) sections[blocks[c].getAttribute('data-block')] = section;
        }
      } else {
        fit('.work-order-print-job-description', '.work-order-print-description-lines');
        fit('.work-order-print-job-items', '.work-order-print-job-lines');
        // The checklist first: when it shrinks, the DORADA box above it grows.
        fit('.work-order-print-delivery-box', '.work-order-print-check-rows');
        fit('.work-order-print-finishing', '.work-order-print-finishing-lines');
      }
      splitItems();
      // The continuation page of a layout: one section per block that did not
      // fit, in the order of the sheet. Stavke alone keep the page they always
      // had (their name in the title, no heading).
      (function () {
        var cont = document.querySelector('.work-order-print-continuation');
        var contLines = cont && cont.querySelector('.work-order-print-continuation-lines');
        if (!cont || !contLines || !blocks.length) return;
        var others = Object.keys(sections).length > 0;
        if (!cont.hidden) {
          var items = document.querySelector('.work-order-print-block-items');
          var stavke = newSection('items', items ? items.getAttribute('data-block-title') : '');
          if (!others) stavke.removeChild(stavke.firstChild);
          stavke.appendChild(contLines);
          sections.items = stavke;
        } else if (!others) {
          return;
        } else {
          contLines.parentNode.removeChild(contLines);
        }
        for (var s = 0; s < blocks.length; s++) {
          var ready = sections[blocks[s].getAttribute('data-block')];
          if (ready) cont.appendChild(ready);
        }
        if (others) {
          cont.querySelector('.work-order-print-continuation-title span:last-child').textContent = 'NASTAVAK';
          cont.hidden = false;
        }
      })();
      // Shrink any numeric stavke cell whose value is too wide for its fixed
      // column, so large figures scale down instead of overflowing.
      var cells = document.querySelectorAll('.work-order-print-job-lines .work-order-print-col-num');
      for (var i = 0; i < cells.length; i++) {
        var cell = cells[i];
        cell.style.fontSize = '';
        var cs = parseFloat(getComputedStyle(cell).fontSize);
        while (cs > MIN && cell.scrollWidth > cell.clientWidth) {
          cs -= 0.5;
          cell.style.fontSize = cs + 'px';
        }
      }
    })();
  </script>
</body>
</html>
{{define "cross"}}<svg class="work-order-print-cross" viewBox="0 0 10 10" aria-hidden="true"><path d="M1.6 1.6 8.4 8.4M8.4 1.6 1.6 8.4"/></svg>{{end}}

{{define "finishing"}}
<div class="work-order-print-finishing{{if not .ShowDelivery}} work-order-print-finishing-solo{{end}}">
  <div class="work-order-print-label">DORADA</div>
  <div class="work-order-print-finishing-lines">
    {{range .FinishingLines}}<div>{{.}}</div>{{end}}
  </div>
</div>
{{end}}
{{define "block-client"}}
<div class="work-order-print-label">KLIJENT</div>
<div class="work-order-print-block-content" data-print-fit>
  <div class="work-order-print-client-name">{{.ClientName}}</div>
  {{if .ClientAddress}}<div class="work-order-print-client-address">{{.ClientAddress}}</div>{{end}}
  {{if or .ClientPib .ClientMb}}
    <div class="work-order-print-client-ids">
      {{if .ClientPib}}<span>PIB: {{.ClientPib}}</span>{{end}}
      {{if .ClientMb}}<span>MB: {{.ClientMb}}</span>{{end}}
    </div>
  {{end}}
</div>
{{end}}
{{define "block-issueDate"}}
<div class="work-order-print-date" data-print-fit>{{.IssueDate}}</div>
<div class="work-order-print-label">DATUM IZDAVANJA</div>
{{end}}
{{define "block-completionDate"}}
<div class="work-order-print-date" data-print-fit>{{.PlannedDate}}</div>
<div class="work-order-print-label">ROK ZAVRŠETKA POSLA</div>
{{end}}
{{define "block-description"}}
<div class="work-order-print-label">OPIS POSLA</div>
<div class="work-order-print-block-content{{if gt .DescriptionColumns 1}} work-order-print-description-columns{{end}}"{{if gt .DescriptionColumns 1}} style="column-count: {{.DescriptionColumns}}"{{end}} data-print-fit>
  {{range .DescriptionLines}}
    <div>{{.}}</div>
  {{end}}
</div>
{{end}}
{{define "block-items"}}
<div class="work-order-print-label">STAVKE</div>
<div class="work-order-print-job-lines" data-print-fit>
  <table class="work-order-print-items-table">
    <thead>
      <tr>
        <th class="work-order-print-col-name">NAZIV</th>
        {{range .ItemHeaders}}<th class="work-order-print-col-num">{{.}}</th>{{end}}
      </tr>
    </thead>
    <tbody>
      {{range $i, $row := .ItemLines}}
        <tr>
          <td class="work-order-print-col-name"><span class="work-order-print-item-number">{{inc $i}}.</span><span class="work-order-print-item-text">{{rich $row.Name}}</span></td>
          {{range $row.Values}}<td class="work-order-print-col-num">{{.}}</td>{{end}}
        </tr>
      {{end}}
    </tbody>
  </table>
</div>
<div class="work-order-print-job-footer">
  {{if .ContactPerson}}
    <div class="work-order-print-contact">{{.ContactPerson}}</div>
  {{end}}
  {{if .TotalPrice}}
    <div class="work-order-print-total">UKUPNA CENA: {{.TotalPrice}}</div>
  {{end}}
</div>
{{end}}
{{define "block-billing"}}
<div class="work-order-print-block-content" data-print-fit>
  {{range .BillingRows}}
    <div class="work-order-print-billing-row">
      <span>{{.Label}}</span>
      <span class="work-order-print-mark">{{if .Checked}}{{template "cross"}}{{end}}</span>
    </div>
  {{end}}
</div>
{{end}}
{{define "block-finishing"}}
<div class="work-order-print-label">DORADA</div>
<div class="work-order-print-block-content" data-print-fit>
  {{range .FinishingLines}}<div>{{.}}</div>{{end}}
</div>
{{end}}
{{define "block-parcels"}}
{{if .Parcels}}
<div class="work-order-print-block-content" data-print-fit>{{template "parcels" .Parcels}}</div>
{{else}}
<div class="work-order-print-label">PAKETI</div>
{{end}}
{{end}}
{{define "block-delivery"}}
<div class="work-order-print-block-content" data-print-fit>
  {{range .DeliveryRows}}
    <div class="work-order-print-check-row">
      <span>{{.Label}}</span>
      <span class="work-order-print-checkbox">{{if .Checked}}{{template "cross"}}{{end}}</span>
    </div>
  {{end}}
</div>
{{end}}
{{define "block-note"}}
<div class="work-order-print-label">NAPOMENA</div>
<div class="work-order-print-block-content" data-print-fit>
  {{range .NoteLines}}
    <div>{{.}}</div>
  {{end}}
</div>
{{end}}
{{define "block-shippingAddress"}}
<div class="work-order-print-label">ADRESA ZA DOSTAVU:</div>
<div class="work-order-print-block-content" data-print-fit>{{.ShippingAddress}}</div>
{{end}}
{{define "block-signature"}}
<div class="work-order-print-signature">
  <div class="work-order-print-label work-order-print-align-right">IZDAO / IZVRŠILAC</div>
  <div class="work-order-print-signature-value" data-print-fit>{{.ExecutedBy}}</div>
</div>
{{end}}
{{define "parcels"}}
<div class="work-order-print-parcels{{if .Blank}} work-order-print-parcels-blank{{end}}">
  <div class="work-order-print-label">PAKETI</div>
  <div class="work-order-print-parcels-count">{{.Count}} KOM</div>
  {{if .Compact}}
    <div class="work-order-print-parcels-list">{{range $i, $w := .Weights}}{{if $i}} · {{end}}{{$w}}{{end}} KG</div>
  {{else}}
    <div class="work-order-print-parcels-list">
      {{range $i, $w := .Weights}}<div>{{inc $i}}. {{$w}} KG</div>{{end}}
    </div>
  {{end}}
  {{if .TotalWeight}}<div class="work-order-print-parcels-summary">UKUPNO: {{.TotalWeight}} KG</div>{{end}}
  <div class="work-order-print-parcels-summary">POŠTARINA ~ {{.Postage}} DIN</div>
</div>
{{end}}`

var parsedTemplate = template.Must(template.New("work_order").Funcs(template.FuncMap{
	// inc renders a 1-based ordinal for enumerated stavke entries.
	"inc": func(i int) int { return i + 1 },
	// rich renders a stavka name as typed, with its **bold** spans.
	"rich": richtext.HTML,
}).Parse(htmlTemplateStr))

// ResolvePrintShippingAddress returns the order's explicit delivery address only.
// It intentionally does not fall back to the client's location address: the
// delivery address is meant to be a separate destination, and the client's own
// address is shown at the top of the nalog (under the client name).
func ResolvePrintShippingAddress(order domain.WorkOrder) string {
	return typedLine(order.Shipping.ShippingAddress)
}

// PrintParcels is the "PAKETI" box: the packages the order is sent in with each
// weight, their total once every package is weighed, and the estimated postage.
// Whatever is not filled in yet prints as a blank line to write on by hand.
type PrintParcels struct {
	Count       string   // number of packages, or a blank line
	Weights     []string // per package (a blank line until weighed), or blank lines
	Compact     bool     // many packages: weights print as one wrapped line
	TotalWeight string   // empty until every package is weighed
	Postage     string   // estimated postage, or a blank line
	Blank       bool     // no packages entered: spaced out for handwriting
}

// printBlank is the line printed where a value is to be written in by hand.
const printBlank = "______"

// printBlankPackageLines is how many blank weight lines an order sent with no
// packages entered gets.
const printBlankPackageLines = 5

// printParcelsCompactFrom is the package count from which the weights print on
// one wrapped line instead of one row each, so the box never outgrows its column.
const printParcelsCompactFrom = 9

// isShippingSent reports whether the order is sent to the client (any delivery
// method except pickup), the case in which packages matter.
func isShippingSent(shipping domain.Shipping) bool {
	return shipping.DeliveryMethod != nil && *shipping.DeliveryMethod != "" &&
		*shipping.DeliveryMethod != domain.DeliveryMethodPickup
}

// ResolvePrintParcels builds the "PAKETI" box. An order that is sent always
// gets it, with blank lines for whatever is not entered so the packer can write
// it in by pen; any other order only when packages or postage were entered.
// nil means no box. Mirrors getPrintParcels in the web print sheet.
func ResolvePrintParcels(shipping domain.Shipping) *PrintParcels {
	hasData := len(shipping.Packages) > 0 || shipping.EstimatedPostage != nil
	if !hasData && !isShippingSent(shipping) {
		return nil
	}
	parcels := &PrintParcels{Count: printBlank, Postage: printBlank}
	if len(shipping.Packages) == 0 {
		parcels.Blank = true
		for range printBlankPackageLines {
			parcels.Weights = append(parcels.Weights, printBlank)
		}
	} else {
		parcels.Count = strconv.Itoa(len(shipping.Packages))
		parcels.Compact = len(shipping.Packages) >= printParcelsCompactFrom
		total := 0.0
		allWeighed := true
		for _, pkg := range shipping.Packages {
			if pkg.WeightKg == nil {
				parcels.Weights = append(parcels.Weights, printBlank)
				allWeighed = false
				continue
			}
			parcels.Weights = append(parcels.Weights, formatQuantity(*pkg.WeightKg))
			total += *pkg.WeightKg
		}
		if allWeighed {
			parcels.TotalWeight = formatQuantity(total)
		}
	}
	if shipping.EstimatedPostage != nil {
		parcels.Postage = formatAmount(*shipping.EstimatedPostage)
	}
	return parcels
}

// RenderWorkOrderHTML renders the printable nalog. Everything shop-configurable
// (section toggles, firm name, document-type default, line-item column order)
// comes from the organization settings, so a new setting does not grow the
// parameter list again; per-order lookups travel in printCtx for the same
// reason. A zero printCtx renders the sheet with the built-in picklist rows and
// no client address or identifiers.
func RenderWorkOrderHTML(order domain.WorkOrder, printCtx PrintContext, settings domain.OrganizationSettings) (string, error) {
	sections := settings.PDFSections
	plannedDate := order.DueDate
	if plannedDate == nil {
		plannedDate = order.CompletionDate
	}

	completed := order.IsCompleted || order.Status == domain.WorkOrderStatusInvoiced

	execBy := ""
	if order.ExecutedBy != nil {
		execBy = *order.ExecutedBy
	}

	itemHeaders, itemLines := orderPrintItemColumns(
		buildPrintItemRows(order),
		settings.PrintItemColumns,
	)

	clientPib := ""
	clientMb := ""
	if printCtx.Customer != nil {
		clientPib = strings.TrimSpace(derefString(printCtx.Customer.Pib))
		clientMb = strings.TrimSpace(derefString(printCtx.Customer.Mb))
	}

	descriptionLines := buildPrintDescriptionLines(order)
	data := WorkOrderPrintData{
		FirmName:           strings.TrimSpace(settings.FirmName),
		OrderNumber:        order.OrderNumber,
		ClientName:         uppercaseString(order.ClientName),
		ClientAddress:      uppercaseLine(printCtx.LocationAddress),
		ClientPib:          clientPib,
		ClientMb:           clientMb,
		IssueDate:          formatOptionalDate(&order.IssueDate),
		DescriptionLines:   descriptionLines,
		DescriptionColumns: printDescriptionColumns(len(descriptionLines)),
		ItemHeaders:        itemHeaders,
		ItemLines:          itemLines,
		TotalPrice:         formatPrintPrice(order.Price),
		ContactPerson:      typedLine(order.ContactPerson),
		DeliveryRows:       getPrintDeliveryRows(order.Shipping, printCtx.EnumValues),
		PlannedDate:        formatOptionalDate(plannedDate),
		BillingRows:        getPrintBillingRows(resolveBillingDocumentType(order, settings.BillingDefaults), printCtx.EnumValues, order.IsPaid),
		NoteLines:          buildPrintNoteLines(order),
		ShippingAddress:    richtext.HTML(ResolvePrintShippingAddress(order)),
		FinishingLines:     buildPrintFinishingLines(order),
		Parcels:            ResolvePrintParcels(order.Shipping),
		Completed:          completed,
		CompletionDate:     formatOptionalDate(order.CompletionDate),
		ExecutedBy:         execBy,

		Grid: buildPrintGrid(settings.PrintLayout),

		ShowDelivery:        sections.Delivery,
		ShowBilling:         sections.Billing,
		ShowShippingAddress: sections.ShippingAddress,
		ShowCompletion:      sections.Completion,
		ShowSignatures:      sections.Signatures,
	}

	var sb strings.Builder
	if err := parsedTemplate.Execute(&sb, data); err != nil {
		return "", err
	}
	return sb.String(), nil
}

// ErrBrowserUnavailable reports that no headless Chrome/Chromium binary could
// be found on this machine, so the PDF step cannot run at all. It is a
// deployment fault, not a bad request: the HTML sheet renders fine, only the
// browser that converts it to PDF is missing. Callers use it to answer with a
// "print is unavailable" message instead of a generic server error.
var ErrBrowserUnavailable = errors.New("no Chrome/Chromium executable found for PDF rendering")

// browserExecPathEnv names the environment variable that pins the browser
// binary. It exists because chromedp's own search only probes a fixed list of
// names on $PATH and silently falls back to "google-chrome" when none match —
// which is what produced `exec: "google-chrome": executable file not found in
// $PATH` in production, where the image ships Chromium under a different name.
const browserExecPathEnv = "IRIS_CHROME_PATH"

// browserCandidates are the binaries tried, in order, when the environment
// variable is unset. Chromium comes first because that is what the container
// images install; the Google Chrome names follow for developer machines.
var browserCandidates = []string{
	"chromium",
	"chromium-browser",
	"headless_shell",
	"headless-shell",
	"google-chrome",
	"google-chrome-stable",
	"chrome",
	"/usr/bin/chromium-browser",
	"/usr/bin/chromium",
	"/usr/bin/google-chrome",
	"/Applications/Chromium.app/Contents/MacOS/Chromium",
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
}

// windowsBrowserCandidates are the usual install locations of Edge and Chrome
// on Windows, where neither is on %PATH%. Elsewhere the variables are unset and
// the list is empty.
func windowsBrowserCandidates() []string {
	var candidates []string
	for _, browser := range []string{`Microsoft\Edge\Application\msedge.exe`, `Google\Chrome\Application\chrome.exe`} {
		for _, variable := range []string{"ProgramFiles", "ProgramFiles(x86)"} {
			if dir := os.Getenv(variable); dir != "" {
				candidates = append(candidates, dir+`\`+browser)
			}
		}
	}
	return candidates
}

// resolveBrowserPath returns an absolute path to the browser used for PDF
// rendering. IRIS_CHROME_PATH wins when set (and is an error when it points at
// nothing, so a typo in deployment config is loud rather than silently ignored);
// otherwise the candidates above are probed on $PATH. It returns
// ErrBrowserUnavailable when nothing is installed, so the failure is reported
// before Chrome is launched rather than as an opaque exec error afterwards.
func resolveBrowserPath() (string, error) {
	if configured := strings.TrimSpace(os.Getenv(browserExecPathEnv)); configured != "" {
		path, err := exec.LookPath(configured)
		if err != nil {
			return "", fmt.Errorf("%w: %s=%q is not executable: %v", ErrBrowserUnavailable, browserExecPathEnv, configured, err)
		}
		return path, nil
	}

	for _, candidate := range append(windowsBrowserCandidates(), browserCandidates...) {
		if path, err := exec.LookPath(candidate); err == nil {
			return path, nil
		}
	}

	return "", fmt.Errorf("%w (%s is unset; searched: %s)", ErrBrowserUnavailable, browserExecPathEnv, strings.Join(browserCandidates, ", "))
}

// CheckBrowserAvailable reports whether a browser for the PDF step is present,
// returning an error wrapping ErrBrowserUnavailable when it is not. The server
// calls it at startup so a misbuilt image is visible in the logs immediately
// instead of on the first print, and tests use it to skip PDF assertions on
// machines with no browser installed.
func CheckBrowserAvailable() error {
	_, err := resolveBrowserPath()
	return err
}

// Reusing one headless Chromium process across requests, instead of launching
// (and tearing down) a fresh one for every PDF, avoids paying a full
// process fork/exec on every print. The shared process is lazily started on
// the first render and lives for the rest of the program; each request just
// opens and closes its own lightweight tab in it.
var (
	browserMu sync.Mutex
	// browserOnce is a pointer (rather than a plain sync.Once) so
	// resetSharedBrowser can arm a fresh one after the browser dies, forcing
	// the next call to relaunch it. All three of these plus browserOnce are
	// only ever read/written while holding browserMu.
	browserOnce   = &sync.Once{}
	browserCtx    context.Context
	browserCancel context.CancelFunc
	browserErr    error

	// renderSemaphore caps concurrent PDF renders (each opens its own tab in
	// the shared browser) at two, so a burst of print requests cannot pile an
	// unbounded number of tabs onto one Chromium process.
	renderSemaphore = make(chan struct{}, 2)
)

// sharedBrowser returns the long-lived headless Chromium context used for PDF
// rendering, launching it on first use. Later calls reuse the same browser
// process until resetSharedBrowser runs (e.g. after the browser died), at
// which point the next call relaunches it.
func sharedBrowser(execPath string) (context.Context, error) {
	for {
		ctx, err, ok := launchSharedBrowser(execPath)
		if ok {
			return ctx, err
		}
		// resetSharedBrowser ran between our snapshot of browserOnce and the
		// read below (a concurrent render saw the browser die). Retry against
		// the fresh Once rather than returning a nil context.
	}
}

// launchSharedBrowser runs the Once-guarded launch and reports the current
// shared browser. ok is false when the state was reset underneath the caller
// and the launch must be re-attempted.
func launchSharedBrowser(execPath string) (context.Context, error, bool) {
	browserMu.Lock()
	once := browserOnce
	browserMu.Unlock()

	once.Do(func() {
		opts := append(chromedp.DefaultExecAllocatorOptions[:],
			chromedp.ExecPath(execPath),
			chromedp.NoSandbox,
			chromedp.DisableGPU,
		)
		// The allocator's parent is a background context, not the caller's
		// request context: the browser process must outlive any single
		// request that happens to trigger its launch.
		allocCtx, _ := chromedp.NewExecAllocator(context.Background(), opts...)
		ctx, cancel := chromedp.NewContext(allocCtx)

		// The first chromedp.Run on a context launches the browser process
		// and opens its initial tab (see chromedp.Run's docs); every
		// per-request render below opens its own separate tab via
		// chromedp.NewContext(ctx) instead of reusing this one, so the only
		// cost of this warm-up call is one idle tab for the process's
		// lifetime.
		launchErr := chromedp.Run(ctx)
		if launchErr != nil {
			cancel()
			ctx, cancel = nil, nil
		}

		browserMu.Lock()
		browserCtx, browserCancel, browserErr = ctx, cancel, launchErr
		if launchErr != nil {
			// Do not pin a failed launch for the life of the process: arm a
			// fresh Once so the next render retries (the error is still
			// returned to this caller below).
			browserOnce = &sync.Once{}
		}
		browserMu.Unlock()
	})

	browserMu.Lock()
	defer browserMu.Unlock()
	if browserErr != nil {
		err := browserErr
		browserErr = nil
		return nil, err, true
	}
	if browserCtx == nil {
		return nil, nil, false
	}
	return browserCtx, nil, true
}

// resetSharedBrowser tears down the shared browser (if any) and arms a fresh
// sync.Once so the next sharedBrowser call relaunches Chromium. Called after a
// render fails in a way that indicates the browser process itself died,
// rather than just one request's tab timing out.
func resetSharedBrowser() {
	browserMu.Lock()
	defer browserMu.Unlock()
	if browserCancel != nil {
		browserCancel()
	}
	browserCtx, browserCancel, browserErr = nil, nil, nil
	browserOnce = &sync.Once{}
}

func RenderWorkOrderPDF(ctx context.Context, order domain.WorkOrder, printCtx PrintContext, settings domain.OrganizationSettings) ([]byte, error) {
	htmlContent, err := RenderWorkOrderHTML(order, printCtx, settings)
	if err != nil {
		return nil, fmt.Errorf("failed to render HTML template: %w", err)
	}
	return RenderHTMLToPDF(ctx, htmlContent, workOrderPageLayout)
}

// PageLayout is the A4 print setup for RenderHTMLToPDF: margins in inches and
// an optional Chrome footer template (it may use the pageNumber/totalPages
// classes; an empty template prints no header or footer).
type PageLayout struct {
	MarginTop, MarginBottom, MarginLeft, MarginRight float64
	FooterTemplate                                   string
}

// workOrderPageLayout is the work-order sheet: 20mm of white space above the
// title, 2mm below so content reaches near the page bottom.
var workOrderPageLayout = PageLayout{MarginTop: 0.787, MarginBottom: 0.0787, MarginLeft: 0.315, MarginRight: 0.315}

// RenderHTMLToPDF prints a self-contained HTML document to an A4 PDF in the
// shared headless browser.
func RenderHTMLToPDF(ctx context.Context, htmlContent string, layout PageLayout) ([]byte, error) {
	execPath, err := resolveBrowserPath()
	if err != nil {
		return nil, err
	}

	// Bound concurrent renders to two: each opens its own tab in the one
	// shared browser below. Wait on the request's own context, not
	// unconditionally, so a cancelled request doesn't queue forever behind
	// others.
	select {
	case renderSemaphore <- struct{}{}:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	defer func() { <-renderSemaphore }()

	sharedCtx, err := sharedBrowser(execPath)
	if err != nil {
		return nil, fmt.Errorf("launch shared chromium: %w", err)
	}

	// One tab per request in the shared browser, closed when this request is
	// done; the browser process itself stays up for the next request.
	taskCtx, cancelTask := chromedp.NewContext(sharedCtx)
	defer cancelTask()

	// Ensure there is a timeout for generation.
	taskCtx, cancelTimeout := context.WithTimeout(taskCtx, 15*time.Second)
	defer cancelTimeout()

	var pdf []byte
	dataURI := "data:text/html;base64," + base64.StdEncoding.EncodeToString([]byte(htmlContent))

	err = chromedp.Run(taskCtx,
		chromedp.Navigate(dataURI),
		chromedp.ActionFunc(func(ctx context.Context) error {
			var err error
			// Print to PDF with exact A4 sheet configuration
			params := page.PrintToPDF().
				WithPrintBackground(true).
				WithPreferCSSPageSize(true).
				WithPaperWidth(8.27).   // A4 Width in inches (210mm)
				WithPaperHeight(11.69). // A4 Height in inches (297mm)
				WithMarginTop(layout.MarginTop).
				WithMarginBottom(layout.MarginBottom).
				WithMarginLeft(layout.MarginLeft).
				WithMarginRight(layout.MarginRight)
			if layout.FooterTemplate != "" {
				params = params.
					WithDisplayHeaderFooter(true).
					WithHeaderTemplate("<span></span>").
					WithFooterTemplate(layout.FooterTemplate)
			}
			pdf, _, err = params.Do(ctx)
			return err
		}),
	)

	if err != nil {
		// A dead browser process cancels its own root context (chromedp's
		// ExecAllocator does this when it loses the browser's websocket
		// connection). Relaunch on the next call instead of wedging every
		// future render behind a browser process that is gone.
		if sharedCtx.Err() != nil {
			resetSharedBrowser()
		}
		return nil, fmt.Errorf("chromedp failed to render PDF: %w", err)
	}

	return pdf, nil
}
