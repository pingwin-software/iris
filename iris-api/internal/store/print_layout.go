package store

import (
	"encoding/json"
	"fmt"

	"github.com/LosBobes/iris/iris-api/internal/domain"
	"github.com/LosBobes/iris/iris-api/internal/printlayout"
)

// parseStoredPrintLayout reads the print_layout setting. Anything that is not
// a layout the current rules accept (the cleared value "null", an older shape,
// a hand-edited row) reads as nil, so the built-in sheet prints instead of a
// broken one.
func parseStoredPrintLayout(value string) *domain.PrintLayout {
	var layout *domain.PrintLayout
	if err := json.Unmarshal([]byte(value), &layout); err != nil || layout == nil {
		return nil
	}
	if printlayout.Validate(*layout) != nil {
		return nil
	}
	normalized := printlayout.Normalize(*layout)
	return &normalized
}

// applyPrintLayoutUpdate puts a new layout (nil clears it) onto the settings
// and returns what to store: the layout value and, when a layout is set, the
// section flags derived from it. Blocks present on the sheet are the truth for
// which sections print, so the four flags that have a block follow them (D-031);
// "completion" has no block and is left alone, and clearing keeps the flags so
// the built-in sheet comes back with the same sections on.
func applyPrintLayoutUpdate(current *domain.OrganizationSettings, layout *domain.PrintLayout) (encodedLayout, encodedSections string, err error) {
	if layout == nil {
		current.PrintLayout = nil
		return "null", "", nil
	}
	if err := printlayout.Validate(*layout); err != nil {
		return "", "", newValidationError(err.Error())
	}
	normalized := printlayout.Normalize(*layout)
	current.PrintLayout = &normalized
	current.PDFSections.Delivery = printlayout.Has(normalized, "delivery")
	current.PDFSections.Billing = printlayout.Has(normalized, "billing")
	current.PDFSections.ShippingAddress = printlayout.Has(normalized, "shippingAddress")
	current.PDFSections.Signatures = printlayout.Has(normalized, "signature")
	rawLayout, err := json.Marshal(normalized)
	if err != nil {
		return "", "", fmt.Errorf("marshal print layout: %w", err)
	}
	rawSections, err := json.Marshal(current.PDFSections)
	if err != nil {
		return "", "", fmt.Errorf("marshal pdf sections: %w", err)
	}
	return string(rawLayout), string(rawSections), nil
}

func clonePrintLayout(layout *domain.PrintLayout) *domain.PrintLayout {
	if layout == nil {
		return nil
	}
	clone := domain.PrintLayout{Version: layout.Version, Blocks: append([]domain.PrintLayoutBlock{}, layout.Blocks...)}
	return &clone
}
