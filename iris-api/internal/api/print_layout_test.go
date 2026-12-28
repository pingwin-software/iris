package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/LosBobes/iris/iris-api/internal/domain"
	"github.com/LosBobes/iris/iris-api/internal/printlayout"
)

// PUT /settings tells an absent printLayout (leave it) from null (clear it),
// refuses a broken layout and lets only admins change it (D-031).
func TestSettingsPrintLayout(t *testing.T) {
	f := newModuleFixture(t, false)
	code, body := f.do(t, f.admin, http.MethodGet, "/settings", "")
	if settings := decodeInto[domain.OrganizationSettings](t, code, http.StatusOK, body); settings.PrintLayout != nil {
		t.Fatalf("fresh layout = %+v", settings.PrintLayout)
	}
	if !strings.Contains(string(body), `"printLayout":null`) {
		t.Fatalf("printLayout is not sent as null: %s", body)
	}

	raw, err := json.Marshal(map[string]any{"printLayout": printlayout.Default()})
	if err != nil {
		t.Fatal(err)
	}
	if code, body := f.do(t, f.operator, http.MethodPut, "/settings", string(raw)); code != http.StatusForbidden {
		t.Fatalf("operator save = %d %s", code, body)
	}
	code, body = f.do(t, f.admin, http.MethodPut, "/settings", string(raw))
	if saved := decodeInto[domain.OrganizationSettings](t, code, http.StatusOK, body); saved.PrintLayout == nil || len(saved.PrintLayout.Blocks) != 12 {
		t.Fatalf("saved layout = %+v", saved.PrintLayout)
	}

	overlapping := `{"printLayout":{"version":1,"blocks":[{"id":"client","x":0,"y":0,"w":9,"h":2},{"id":"note","x":0,"y":0,"w":4,"h":4}]}}`
	if code, body := f.do(t, f.admin, http.MethodPut, "/settings", overlapping); code != http.StatusUnprocessableEntity ||
		!strings.Contains(string(body), "preklapaju") {
		t.Fatalf("overlap = %d %s", code, body)
	}

	code, body = f.do(t, f.admin, http.MethodPut, "/settings", `{"firmName":"Demo d.o.o."}`)
	if kept := decodeInto[domain.OrganizationSettings](t, code, http.StatusOK, body); kept.PrintLayout == nil {
		t.Fatal("a save without printLayout cleared it")
	}

	code, body = f.do(t, f.admin, http.MethodPut, "/settings", `{"printLayout":null}`)
	if cleared := decodeInto[domain.OrganizationSettings](t, code, http.StatusOK, body); cleared.PrintLayout != nil {
		t.Fatalf("layout after null = %+v", cleared.PrintLayout)
	}
}
