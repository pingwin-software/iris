package domain

// SpecialItem groups the special (ad-hoc) work-order lines that share a kind and
// a name: work sold without a catalog entry. It is derived from the orders on
// read, never stored. Name comparison ignores bold markers, letter case and
// spacing.
type SpecialItem struct {
	Name string              `json:"name"`
	Kind InvoiceLineItemKind `json:"kind"`
	// Unit and LastUnitPrice come from the newest order that uses the item.
	Unit          InvoiceUnit `json:"unit"`
	LastUnitPrice float64     `json:"lastUnitPrice"`
	LastUsedOn    string      `json:"lastUsedOn"`
	// OrderCount counts every order with the item, cancelled ones included.
	OrderCount int `json:"orderCount"`
	// Revenue and Profit leave cancelled orders out. Profit covers only lines
	// whose cost is known.
	Revenue float64 `json:"revenue"`
	// Admin-only figures; nil for other roles. LastUnitCost is also nil while no
	// line has a cost.
	LastUnitCost  *float64 `json:"lastUnitCost"`
	Profit        *float64 `json:"profit"`
	UncostedLines *int     `json:"uncostedLines"`
}

// SpecialItemUse is one work-order line of a special item.
type SpecialItemUse struct {
	WorkOrderID         string               `json:"workOrderId"`
	OrderNumber         string               `json:"orderNumber"`
	ClientName          string               `json:"clientName"`
	Status              WorkOrderStatus      `json:"status"`
	IssueDate           string               `json:"issueDate"`
	BillingDocumentType *BillingDocumentType `json:"billingDocumentType"`
	LineID              string               `json:"lineId"`
	Quantity            float64              `json:"quantity"`
	Unit                InvoiceUnit          `json:"unit"`
	UnitPrice           float64              `json:"unitPrice"`
	// UnitCost is admin-only; nil also means the cost is not entered yet.
	UnitCost *float64 `json:"unitCost"`
}

// SpecialItemListResult is a page of special items plus the total match count.
type SpecialItemListResult struct {
	Items []SpecialItem `json:"items"`
	Total int           `json:"total"`
}

// SpecialItemDetail is one special item with every line that uses it, newest
// order first.
type SpecialItemDetail struct {
	Item SpecialItem      `json:"item"`
	Uses []SpecialItemUse `json:"uses"`
}
