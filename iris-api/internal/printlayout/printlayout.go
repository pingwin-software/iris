// Package printlayout holds the rules for an organization's arrangement of the
// printed work order (D-031): the sheet's grid, the known blocks with their
// minimum sizes, the default arrangement and validation.
//
// apps/web/src/lib/print-layout.ts is its TypeScript twin. Both are pinned by
// testdata/print_layout_cases.json, so change the three together.
package printlayout

import (
	"errors"
	"sort"

	"github.com/LosBobes/iris/iris-api/internal/domain"
)

const (
	// Columns and Rows are the size of the grid the sheet body is divided into.
	Columns = 12
	Rows    = 24
	// Version is the only layout version understood so far.
	Version = 1
)

// Spec describes one block type.
type Spec struct {
	ID string
	// Required blocks can be moved and resized but never switched off.
	Required bool
	// MinW and MinH are the smallest size, in cells, at which the block's
	// content is still usable whatever the organization's data.
	MinW, MinH int
}

var specs = []Spec{
	{ID: "client", Required: true, MinW: 4, MinH: 2},
	{ID: "issueDate", Required: true, MinW: 2, MinH: 1},
	{ID: "completionDate", MinW: 2, MinH: 1},
	{ID: "description", Required: true, MinW: 4, MinH: 2},
	{ID: "items", Required: true, MinW: 6, MinH: 4},
	{ID: "billing", MinW: 3, MinH: 2},
	{ID: "finishing", MinW: 2, MinH: 2},
	{ID: "parcels", MinW: 2, MinH: 3},
	{ID: "delivery", MinW: 3, MinH: 5},
	{ID: "note", Required: true, MinW: 3, MinH: 2},
	{ID: "shippingAddress", MinW: 3, MinH: 2},
	{ID: "signature", MinW: 3, MinH: 2},
}

// Specs returns every block type in sheet order.
func Specs() []Spec {
	return append([]Spec(nil), specs...)
}

func specFor(id string) (Spec, bool) {
	for _, spec := range specs {
		if spec.ID == id {
			return spec, true
		}
	}
	return Spec{}, false
}

// Default is today's sheet expressed on the grid: what the editor starts from.
func Default() domain.PrintLayout {
	return domain.PrintLayout{Version: Version, Blocks: []domain.PrintLayoutBlock{
		{ID: "client", X: 0, Y: 0, W: 9, H: 2},
		{ID: "issueDate", X: 9, Y: 0, W: 3, H: 1},
		{ID: "completionDate", X: 9, Y: 1, W: 3, H: 1},
		{ID: "description", X: 0, Y: 2, W: 12, H: 3},
		{ID: "items", X: 0, Y: 5, W: 9, H: 10},
		{ID: "parcels", X: 9, Y: 5, W: 3, H: 5},
		{ID: "finishing", X: 9, Y: 10, W: 3, H: 4},
		{ID: "delivery", X: 9, Y: 14, W: 3, H: 8},
		{ID: "billing", X: 0, Y: 15, W: 9, H: 3},
		{ID: "note", X: 0, Y: 18, W: 4, H: 4},
		{ID: "shippingAddress", X: 4, Y: 18, W: 5, H: 4},
		{ID: "signature", X: 0, Y: 22, W: 12, H: 2},
	}}
}

// The messages are shown to the admin as they are, hence Serbian.
var (
	errVersion  = errors.New("Nepoznata verzija rasporeda naloga.")
	errUnknown  = errors.New("Raspored naloga sadrži nepoznat blok.")
	errDup      = errors.New("Blok se u rasporedu naloga pojavljuje dva puta.")
	errOutside  = errors.New("Blok izlazi van lista.")
	errTooSmall = errors.New("Blok je manji od najmanje dozvoljene veličine.")
	errOverlap  = errors.New("Blokovi u rasporedu naloga se preklapaju.")
	errRequired = errors.New("U rasporedu naloga nedostaje obavezan blok.")
)

// Validate reports the first rule the layout breaks, or nil. The checks run in
// a fixed order (version, then per block: known, unique, inside the sheet,
// minimum size, overlap; then required blocks) that the TypeScript twin keeps.
func Validate(layout domain.PrintLayout) error {
	if layout.Version != Version {
		return errVersion
	}
	seen := map[string]bool{}
	var taken [Rows][Columns]bool
	for _, b := range layout.Blocks {
		spec, ok := specFor(b.ID)
		if !ok {
			return errUnknown
		}
		if seen[b.ID] {
			return errDup
		}
		seen[b.ID] = true
		// Compared without sums: a huge coordinate must not wrap around.
		if b.X < 0 || b.Y < 0 || b.W < 1 || b.H < 1 || b.W > Columns || b.H > Rows || b.X > Columns-b.W || b.Y > Rows-b.H {
			return errOutside
		}
		if b.W < spec.MinW || b.H < spec.MinH {
			return errTooSmall
		}
		for y := b.Y; y < b.Y+b.H; y++ {
			for x := b.X; x < b.X+b.W; x++ {
				if taken[y][x] {
					return errOverlap
				}
				taken[y][x] = true
			}
		}
	}
	for _, spec := range specs {
		if spec.Required && !seen[spec.ID] {
			return errRequired
		}
	}
	return nil
}

// Normalize returns a copy with the current version and the blocks in reading
// order (top to bottom, then left to right), so equal layouts store equally.
func Normalize(layout domain.PrintLayout) domain.PrintLayout {
	blocks := append([]domain.PrintLayoutBlock{}, layout.Blocks...)
	sort.SliceStable(blocks, func(i, j int) bool {
		if blocks[i].Y != blocks[j].Y {
			return blocks[i].Y < blocks[j].Y
		}
		return blocks[i].X < blocks[j].X
	})
	return domain.PrintLayout{Version: Version, Blocks: blocks}
}

// Has reports whether the block is on the sheet.
func Has(layout domain.PrintLayout, id string) bool {
	for _, b := range layout.Blocks {
		if b.ID == id {
			return true
		}
	}
	return false
}
