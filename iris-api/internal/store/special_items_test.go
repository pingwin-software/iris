package store

import (
	"context"
	"os"
	"testing"

	"github.com/LosBobes/iris/iris-api/internal/domain"
	"github.com/LosBobes/iris/iris-api/internal/testutil"
)

type specialItemStore interface {
	CreateWorkOrder(context.Context, domain.CreateWorkOrderInput) (*domain.WorkOrder, error)
	UpdateWorkOrder(context.Context, string, domain.UpdateWorkOrderInput) (*domain.WorkOrder, error)
	CatalogItems(context.Context, CatalogItemQuery) (CatalogItemListResult, error)
	UpsertCatalogItem(context.Context, domain.CatalogItem, string) (*domain.CatalogItem, error)
	StockLevels(context.Context, StockLevelQuery) (domain.StockLevelList, error)
	CatalogItemsMissingPrices(context.Context, CatalogCleanupFilter) ([]domain.CatalogItem, error)
}

func eachSpecialItemStore(t *testing.T, run func(t *testing.T, ctx context.Context, s specialItemStore)) {
	ctx := testTenantContext()
	t.Run("sqlite", func(t *testing.T) { run(t, ctx, costTestStore(t, ctx)) })
	if dsn := os.Getenv(postgresTestDSNEnv); dsn != "" {
		t.Run("postgres", func(t *testing.T) {
			s := newPostgresStoreForTest(t, ctx, dsn)
			defer s.Close()
			run(t, ctx, s)
		})
	}
	t.Run("fixtures", func(t *testing.T) { run(t, ctx, NewFixtureStore(testutil.FixtureDir(t))) })
}

func typedLine(id, name string, price float64) domain.InvoiceLineItem {
	return domain.InvoiceLineItem{
		ID: id, Kind: domain.InvoiceLineItemKindService, Description: name, Quantity: 1, Unit: "kom", UnitPrice: price,
	}
}

func saveTyped(t *testing.T, ctx context.Context, s specialItemStore, lines ...domain.InvoiceLineItem) *domain.WorkOrder {
	t.Helper()
	order, err := s.CreateWorkOrder(ctx, domain.CreateWorkOrderInput{
		ClientName: "Kupac", JobDescription: "Posao", IssueDate: "2031-01-10", IssuedBy: "admin",
		InvoiceDraft: domain.InvoiceDraft{Status: domain.InvoiceDraftStatusDraft, LineItems: lines},
	})
	if err != nil {
		t.Fatalf("create order: %v", err)
	}
	return order
}

func resave(t *testing.T, ctx context.Context, s specialItemStore, id string, lines ...domain.InvoiceLineItem) *domain.WorkOrder {
	t.Helper()
	order, err := s.UpdateWorkOrder(ctx, id, rawUpdate(t, map[string]any{
		"invoiceDraft": domain.InvoiceDraft{Status: domain.InvoiceDraftStatusDraft, LineItems: lines},
	}))
	if err != nil || order == nil {
		t.Fatalf("update order: %v %v", order, err)
	}
	return order
}

func specialsOf(t *testing.T, ctx context.Context, s specialItemStore) []domain.CatalogItem {
	t.Helper()
	yes := true
	list, err := s.CatalogItems(ctx, CatalogItemQuery{Special: &yes})
	if err != nil {
		t.Fatalf("list special items: %v", err)
	}
	return list.Items
}

func TestTypedLineBecomesOneSpecialItem(t *testing.T) {
	eachSpecialItemStore(t, func(t *testing.T, ctx context.Context, s specialItemStore) {
		first := saveTyped(t, ctx, s, typedLine("a", "Montaža", 0))
		if specials := specialsOf(t, ctx, s); len(specials) != 1 || specials[0].SalePrice != nil {
			t.Fatalf("after an unpriced line: %+v", specials)
		}
		second := saveTyped(t, ctx, s, typedLine("a", " **MONTAŽA** ", 150), typedLine("b", "  ", 1))
		specials := specialsOf(t, ctx, s)
		if len(specials) != 1 || specials[0].SalePrice == nil || *specials[0].SalePrice != 150 {
			t.Fatalf("after a priced line: %+v", specials)
		}
		for _, order := range []*domain.WorkOrder{first, second} {
			if id := order.InvoiceDraft.LineItems[0].CatalogItemID; id == nil || *id != specials[0].ID {
				t.Fatalf("line not linked: %+v", order.InvoiceDraft.LineItems[0])
			}
		}
		if second.InvoiceDraft.LineItems[1].CatalogItemID != nil {
			t.Fatal("a nameless line was linked")
		}
	})
}

func TestTypedLineReusesRegularItem(t *testing.T) {
	eachSpecialItemStore(t, func(t *testing.T, ctx context.Context, s specialItemStore) {
		regular, err := s.UpsertCatalogItem(ctx, domain.CatalogItem{
			Name: "Sečenje na meru", Kind: domain.CatalogItemKindService, SalePrice: fptr(10), IsActive: true,
		}, "")
		if err != nil {
			t.Fatal(err)
		}
		order := saveTyped(t, ctx, s, typedLine("a", "sečenje na meru", 12))
		if id := order.InvoiceDraft.LineItems[0].CatalogItemID; id == nil || *id != regular.ID || len(specialsOf(t, ctx, s)) != 0 {
			t.Fatalf("line = %+v", order.InvoiceDraft.LineItems[0])
		}
	})
}

func TestRenamingTypedLine(t *testing.T) {
	eachSpecialItemStore(t, func(t *testing.T, ctx context.Context, s specialItemStore) {
		order := saveTyped(t, ctx, s, typedLine("a", "Montza", 100))
		id := *order.InvoiceDraft.LineItems[0].CatalogItemID
		// An older client sends the line without its link.
		order = resave(t, ctx, s, order.ID, typedLine("a", "Montaža", 100))
		specials := specialsOf(t, ctx, s)
		if len(specials) != 1 || specials[0].Name != "Montaža" || specials[0].ID != id {
			t.Fatalf("typo fix: %+v", specials)
		}

		other := saveTyped(t, ctx, s, typedLine("a", "Montaža", 100))
		line := other.InvoiceDraft.LineItems[0]
		line.Description = "Demontaža"
		other = resave(t, ctx, s, other.ID, line)
		if specials = specialsOf(t, ctx, s); len(specials) != 2 || *other.InvoiceDraft.LineItems[0].CatalogItemID == id {
			t.Fatalf("rename of a shared item: %+v", specials)
		}
		if *order.InvoiceDraft.LineItems[0].CatalogItemID != id {
			t.Fatal("the first order moved")
		}
	})
}

func TestSpecialItemCostStaysOnTheOrder(t *testing.T) {
	eachSpecialItemStore(t, func(t *testing.T, ctx context.Context, s specialItemStore) {
		order := saveTyped(t, ctx, s, typedLine("a", "Montaža", 100))
		if !order.NeedsCostReview {
			t.Fatal("no cost review")
		}
		item := specialsOf(t, ctx, s)[0]
		item.PurchasePrice = fptr(30)
		if _, err := s.UpsertCatalogItem(ctx, item, ""); err != nil {
			t.Fatal(err)
		}
		line := order.InvoiceDraft.LineItems[0]
		line.UnitCost = fptr(55)
		if order = resave(t, ctx, s, order.ID, line); *order.InvoiceDraft.LineItems[0].UnitCost != 55 || order.NeedsCostReview {
			t.Fatalf("typed cost lost: %+v", order.InvoiceDraft.LineItems[0])
		}
		done, err := s.UpdateWorkOrder(ctx, order.ID, rawUpdate(t, map[string]any{"status": "assigned"}))
		if err != nil || *done.InvoiceDraft.LineItems[0].UnitCost != 55 {
			t.Fatalf("cost after a status change: %+v %v", done, err)
		}
	})
}

func TestStandInLineStaysOutOfCatalog(t *testing.T) {
	eachSpecialItemStore(t, func(t *testing.T, ctx context.Context, s specialItemStore) {
		order, err := s.CreateWorkOrder(ctx, domain.CreateWorkOrderInput{
			ClientName: "Kupac", JobDescription: "Dugačak opis posla", IssueDate: "2031-01-10", IssuedBy: "admin", Price: fptr(500),
		})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := s.UpdateWorkOrder(ctx, order.ID, rawUpdate(t, map[string]any{"jobDescription": "Drugi opis"})); err != nil {
			t.Fatal(err)
		}
		if specials := specialsOf(t, ctx, s); len(specials) != 0 {
			t.Fatalf("specials = %+v", specials)
		}
	})
}

func TestSpecialArticleStaysOutOfStockAndCleanup(t *testing.T) {
	eachSpecialItemStore(t, func(t *testing.T, ctx context.Context, s specialItemStore) {
		line := typedLine("a", "Ram po meri", 0)
		line.Kind = domain.InvoiceLineItemKindGoods
		saveTyped(t, ctx, s, line)
		levels, err := s.StockLevels(ctx, StockLevelQuery{})
		if err != nil {
			t.Fatal(err)
		}
		for _, level := range levels.Items {
			if level.Name == "Ram po meri" {
				t.Fatal("listed in stock without a movement")
			}
		}
		missing, err := s.CatalogItemsMissingPrices(ctx, CatalogCleanupFilter{
			Kinds: []domain.CatalogItemKind{domain.CatalogItemKindArticle}, Missing: CleanupMissingBoth,
		})
		if err != nil {
			t.Fatal(err)
		}
		for _, item := range missing {
			if item.IsSpecial {
				t.Fatalf("cleanup would delete %+v", item)
			}
		}
	})
}

func TestSpecialItemsMigrationLinksExistingOrders(t *testing.T) {
	ctx := testTenantContext()
	t.Run("sqlite", func(t *testing.T) { checkSpecialItemsMigration(t, ctx, costTestStore(t, ctx)) })
	if dsn := os.Getenv(postgresTestDSNEnv); dsn != "" {
		t.Run("postgres", func(t *testing.T) {
			s := newPostgresStoreForTest(t, ctx, dsn)
			defer s.Close()
			checkSpecialItemsMigration(t, ctx, s)
		})
	}
}

func checkSpecialItemsMigration(t *testing.T, ctx context.Context, s *SQLiteStore) {
	t.Helper()
	old := saveTyped(t, ctx, s, typedLine("a", "Montaža", 100), typedLine("b", "Sečenje & <savijanje>", 7))
	later, err := s.CreateWorkOrder(ctx, domain.CreateWorkOrderInput{
		ClientName: "Kupac", JobDescription: "Posao", IssueDate: "2031-05-10", IssuedBy: "admin",
		InvoiceDraft: domain.InvoiceDraft{Status: domain.InvoiceDraftStatusDraft, LineItems: []domain.InvoiceLineItem{typedLine("a", "montaža", 180)}},
	})
	if err != nil {
		t.Fatal(err)
	}
	// Back to how the orders were stored before v34.
	for _, order := range []*domain.WorkOrder{old, later} {
		for i := range order.InvoiceDraft.LineItems {
			order.InvoiceDraft.LineItems[i].CatalogItemID = nil
		}
		if err := s.PutWorkOrder(ctx, *order); err != nil {
			t.Fatal(err)
		}
	}
	for _, statement := range []string{
		`DELETE FROM catalog_items`,
		`ALTER TABLE catalog_items DROP COLUMN is_special`,
		`DELETE FROM schema_migrations WHERE version = 34`,
	} {
		if _, err := s.db.ExecContext(ctx, statement); err != nil {
			t.Fatal(err)
		}
	}
	if err := specialCatalogItemsMigration(ctx, s.db); err != nil {
		t.Fatal(err)
	}

	byName := map[string]domain.CatalogItem{}
	for _, item := range specialsOf(t, ctx, s) {
		byName[item.Name] = item
	}
	if len(byName) != 2 || *byName["montaža"].SalePrice != 180 || *byName["Sečenje & <savijanje>"].SalePrice != 7 {
		t.Fatalf("specials = %+v", byName)
	}
	list, err := s.WorkOrders(ctx, WorkOrderListQuery{Summary: true})
	if err != nil {
		t.Fatal(err)
	}
	for _, summary := range list.Items {
		full, err := s.WorkOrderByID(ctx, summary.ID)
		if err != nil {
			t.Fatal(err)
		}
		for i, line := range full.InvoiceDraft.LineItems {
			want := byName[line.Description].ID
			if line.Description == "Montaža" {
				want = byName["montaža"].ID
			}
			if line.CatalogItemID == nil || *line.CatalogItemID != want || *summary.InvoiceDraft.LineItems[i].CatalogItemID != want {
				t.Fatalf("line = %+v, want %s", line, want)
			}
		}
		if full.ID == old.ID && (full.UpdatedAt != old.UpdatedAt || full.InvoiceDraft.LineItems[0].UnitPrice != 100 || !full.NeedsCostReview) {
			t.Fatalf("order changed: %+v", full)
		}
	}
}
