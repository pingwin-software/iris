package printlayout

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"

	"github.com/LosBobes/iris/iris-api/internal/domain"
)

type sharedCases struct {
	Default domain.PrintLayout `json:"default"`
	Valid   []struct {
		Name   string             `json:"name"`
		Layout domain.PrintLayout `json:"layout"`
	} `json:"valid"`
	Invalid []struct {
		Name    string             `json:"name"`
		Layout  domain.PrintLayout `json:"layout"`
		Message string             `json:"message"`
	} `json:"invalid"`
}

// The cases file is shared with apps/web/src/lib/print-layout.test.ts so the
// Go and TypeScript rules cannot drift apart.
func loadSharedCases(t *testing.T) sharedCases {
	t.Helper()
	raw, err := os.ReadFile("../../testdata/print_layout_cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases sharedCases
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	return cases
}

func TestDefaultIsValid(t *testing.T) {
	if err := Validate(Default()); err != nil {
		t.Fatalf("default layout is invalid: %v", err)
	}
}

func TestDefaultMatchesSharedCases(t *testing.T) {
	if got, want := Default(), loadSharedCases(t).Default; !reflect.DeepEqual(got, want) {
		t.Errorf("Default() = %+v, shared cases say %+v", got, want)
	}
}

func TestSharedCases(t *testing.T) {
	cases := loadSharedCases(t)
	if len(cases.Valid) == 0 || len(cases.Invalid) == 0 {
		t.Fatal("shared cases are empty")
	}
	for _, c := range cases.Valid {
		if err := Validate(c.Layout); err != nil {
			t.Errorf("%s: unexpected error %v", c.Name, err)
		}
	}
	for _, c := range cases.Invalid {
		err := Validate(c.Layout)
		if err == nil {
			t.Errorf("%s: expected %q, got no error", c.Name, c.Message)
		} else if err.Error() != c.Message {
			t.Errorf("%s: error %q, want %q", c.Name, err.Error(), c.Message)
		}
	}
}

func TestDefaultCoversEveryCell(t *testing.T) {
	var covered [Rows][Columns]int
	for _, b := range Default().Blocks {
		for y := b.Y; y < b.Y+b.H; y++ {
			for x := b.X; x < b.X+b.W; x++ {
				covered[y][x]++
			}
		}
	}
	for y := range covered {
		for x := range covered[y] {
			if covered[y][x] != 1 {
				t.Fatalf("cell (%d,%d) covered %d times", x, y, covered[y][x])
			}
		}
	}
}

func TestSpecsListEveryDefaultBlock(t *testing.T) {
	specs := Specs()
	if len(specs) != len(Default().Blocks) {
		t.Fatalf("%d specs for %d default blocks", len(specs), len(Default().Blocks))
	}
	for _, spec := range specs {
		if !Has(Default(), spec.ID) {
			t.Errorf("default layout lacks %q", spec.ID)
		}
	}
	if Has(Default(), "logo") {
		t.Error("Has reports an unknown block")
	}
}

func TestNormalizeOrdersBlocks(t *testing.T) {
	layout := domain.PrintLayout{Blocks: []domain.PrintLayoutBlock{
		{ID: "note", X: 0, Y: 18, W: 4, H: 4},
		{ID: "issueDate", X: 9, Y: 0, W: 3, H: 1},
		{ID: "client", X: 0, Y: 0, W: 9, H: 2},
	}}
	got := Normalize(layout)
	if got.Version != Version {
		t.Errorf("version %d, want %d", got.Version, Version)
	}
	var ids []string
	for _, b := range got.Blocks {
		ids = append(ids, b.ID)
	}
	if want := []string{"client", "issueDate", "note"}; !reflect.DeepEqual(ids, want) {
		t.Errorf("order %v, want %v", ids, want)
	}
	if layout.Blocks[0].ID != "note" {
		t.Error("Normalize changed its argument")
	}
}
