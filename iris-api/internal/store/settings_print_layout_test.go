package store

import (
	"context"
	"encoding/json"
	"reflect"
	"testing"

	"github.com/LosBobes/iris/iris-api/internal/domain"
	"github.com/LosBobes/iris/iris-api/internal/printlayout"
)

type printLayoutSettingsStore interface {
	OrganizationSettings(ctx context.Context) (domain.OrganizationSettings, error)
	UpdateOrganizationSettings(ctx context.Context, update domain.OrganizationSettingsUpdate) (domain.OrganizationSettings, error)
}

func setPrintLayout(layout domain.PrintLayout) domain.OrganizationSettingsUpdate {
	return domain.OrganizationSettingsUpdate{PrintLayout: domain.OptionalPrintLayout{Set: true, Value: &layout}}
}

func withoutBlocks(layout domain.PrintLayout, ids ...string) domain.PrintLayout {
	out := domain.PrintLayout{Version: layout.Version}
	for _, b := range layout.Blocks {
		drop := false
		for _, id := range ids {
			drop = drop || b.ID == id
		}
		if !drop {
			out.Blocks = append(out.Blocks, b)
		}
	}
	return out
}

// checkPrintLayoutSettings is the behavior every settings store must show for
// the print layout (D-031).
func checkPrintLayoutSettings(t *testing.T, ctx context.Context, s printLayoutSettingsStore) {
	t.Helper()
	settings, err := s.OrganizationSettings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if settings.PrintLayout != nil {
		t.Fatalf("a fresh organization has a layout: %+v", settings.PrintLayout)
	}

	// Stored and read back normalized: reading order, whatever order came in.
	shuffled := printlayout.Default()
	last := len(shuffled.Blocks) - 1
	shuffled.Blocks[0], shuffled.Blocks[last] = shuffled.Blocks[last], shuffled.Blocks[0]
	if _, err = s.UpdateOrganizationSettings(ctx, setPrintLayout(shuffled)); err != nil {
		t.Fatal(err)
	}
	if settings, err = s.OrganizationSettings(ctx); err != nil {
		t.Fatal(err)
	}
	if settings.PrintLayout == nil || !reflect.DeepEqual(*settings.PrintLayout, printlayout.Default()) {
		t.Fatalf("layout after save = %+v, want the default in reading order", settings.PrintLayout)
	}
	if !settings.PDFSections.Delivery || !settings.PDFSections.Signatures {
		t.Fatalf("sections after saving the full layout = %+v", settings.PDFSections)
	}

	// An invalid layout is refused and nothing changes.
	overlapping := printlayout.Default()
	overlapping.Blocks[1].X = 0
	if _, err = s.UpdateOrganizationSettings(ctx, setPrintLayout(overlapping)); err == nil {
		t.Fatal("an overlapping layout was accepted")
	} else if err.Error() != "Blokovi u rasporedu naloga se preklapaju." {
		t.Fatalf("error = %q", err.Error())
	}
	if settings, err = s.OrganizationSettings(ctx); err != nil {
		t.Fatal(err)
	}
	if settings.PrintLayout == nil || !reflect.DeepEqual(*settings.PrintLayout, printlayout.Default()) {
		t.Fatal("a refused layout changed the stored one")
	}

	// Switching blocks off drives the section flags; completion is not ours.
	completionOff := domain.PDFSections{Delivery: true, Billing: true, ShippingAddress: true, Completion: false, Signatures: true}
	if _, err = s.UpdateOrganizationSettings(ctx, domain.OrganizationSettingsUpdate{PDFSections: &completionOff}); err != nil {
		t.Fatal(err)
	}
	if settings, err = s.UpdateOrganizationSettings(ctx, setPrintLayout(withoutBlocks(printlayout.Default(), "delivery", "signature"))); err != nil {
		t.Fatal(err)
	}
	want := domain.PDFSections{Delivery: false, Billing: true, ShippingAddress: true, Completion: false, Signatures: false}
	if settings.PDFSections != want {
		t.Fatalf("derived sections = %+v, want %+v", settings.PDFSections, want)
	}
	if settings.PrintLayout == nil || printlayout.Has(*settings.PrintLayout, "delivery") {
		t.Fatalf("returned layout = %+v", settings.PrintLayout)
	}

	// An update that does not mention the layout leaves it alone.
	name := "Štamparija Test"
	if settings, err = s.UpdateOrganizationSettings(ctx, domain.OrganizationSettingsUpdate{FirmName: &name}); err != nil {
		t.Fatal(err)
	}
	if settings.PrintLayout == nil {
		t.Fatal("a firm-name save cleared the layout")
	}

	// Clearing returns to the built-in sheet and keeps the flags as derived.
	if settings, err = s.UpdateOrganizationSettings(ctx, domain.OrganizationSettingsUpdate{PrintLayout: domain.OptionalPrintLayout{Set: true}}); err != nil {
		t.Fatal(err)
	}
	if settings.PrintLayout != nil {
		t.Fatalf("layout after clearing = %+v", settings.PrintLayout)
	}
	if settings.PDFSections != want {
		t.Fatalf("sections after clearing = %+v, want %+v", settings.PDFSections, want)
	}
	if settings, err = s.OrganizationSettings(ctx); err != nil {
		t.Fatal(err)
	}
	if settings.PrintLayout != nil || settings.PDFSections != want {
		t.Fatalf("after clearing, a fresh read gives %+v / %+v", settings.PrintLayout, settings.PDFSections)
	}
}

func scenarioPrintLayoutSettings(t *testing.T, ctx context.Context, s *SQLStore) {
	actor := AuditActor{AdminID: "platform-1", AdminUsername: "ops", IP: "127.0.0.1"}
	tenant, err := s.PlatformCreateTenant(ctx, actor, domain.PlatformCreateTenantInput{
		Name: "Štamparija", Slug: "stamparija-raspored", AdminUsername: "sef", AdminPassword: "lozinka123",
	})
	if err != nil {
		t.Fatal(err)
	}
	tenantCtx := ContextWithTenant(context.Background(), tenant.ID)
	checkPrintLayoutSettings(t, tenantCtx, s)

	// A stored value that no longer passes the rules reads as "no layout", so
	// the sheet still prints.
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := upsertSettingTx(ctx, tx, tenant.ID, printLayoutSettingKey, `{"version":1,"blocks":[]}`); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	s.invalidateSettings(tenant.ID)
	settings, err := s.OrganizationSettings(tenantCtx)
	if err != nil {
		t.Fatal(err)
	}
	if settings.PrintLayout != nil {
		t.Fatalf("an invalid stored layout was served: %+v", settings.PrintLayout)
	}
}

func TestFixtureStorePrintLayoutSettings(t *testing.T) {
	checkPrintLayoutSettings(t, context.Background(), NewFixtureStore(t.TempDir()))
}

func TestOptionalPrintLayoutUnmarshal(t *testing.T) {
	var absent, null, set domain.OrganizationSettingsUpdate
	if err := json.Unmarshal([]byte(`{"firmName":"x"}`), &absent); err != nil {
		t.Fatal(err)
	}
	if absent.PrintLayout.Set {
		t.Error("an absent key counts as set")
	}
	if err := json.Unmarshal([]byte(`{"printLayout":null}`), &null); err != nil {
		t.Fatal(err)
	}
	if !null.PrintLayout.Set || null.PrintLayout.Value != nil {
		t.Errorf("null = %+v, want set with no value", null.PrintLayout)
	}
	if err := json.Unmarshal([]byte(`{"printLayout":{"version":1,"blocks":[{"id":"client","x":0,"y":0,"w":9,"h":2}]}}`), &set); err != nil {
		t.Fatal(err)
	}
	if !set.PrintLayout.Set || set.PrintLayout.Value == nil || len(set.PrintLayout.Value.Blocks) != 1 || set.PrintLayout.Value.Blocks[0].W != 9 {
		t.Errorf("object = %+v", set.PrintLayout)
	}
}
