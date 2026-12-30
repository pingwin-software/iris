package domain

// CatalogItemUsage sums up the work-order lines linked to one catalog item,
// read from the orders on request.
type CatalogItemUsage struct {
	// OrderCount counts every order with the item, cancelled ones included.
	OrderCount int `json:"orderCount"`
	// LastUnitPrice and LastUsedOn come from the newest order; nil when unused.
	LastUnitPrice *float64 `json:"lastUnitPrice"`
	LastUsedOn    *string  `json:"lastUsedOn"`
	// Revenue and Profit leave cancelled orders out. Profit covers only lines
	// whose cost is known.
	Revenue float64 `json:"revenue"`
	// Admin-only figures; nil for other roles. LastUnitCost is also nil while no
	// line has a cost.
	LastUnitCost  *float64 `json:"lastUnitCost"`
	Profit        *float64 `json:"profit"`
	UncostedLines *int     `json:"uncostedLines"`
	// Uses are the lines, newest order first.
	Uses []CatalogItemUse `json:"uses"`
}

// CatalogItemUse is one work-order line of a catalog item.
type CatalogItemUse struct {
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
