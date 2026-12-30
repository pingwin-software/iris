package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/LosBobes/iris/iris-api/internal/domain"
	"github.com/LosBobes/iris/iris-api/internal/specialitems"
)

// specialItemCatalog is what linkSpecialLines needs from the catalog; both
// stores implement it.
type specialItemCatalog interface {
	// items lists the organization's catalog, oldest item first.
	items() []domain.CatalogItem
	create(item domain.CatalogItem) (domain.CatalogItem, error)
	rename(itemID, name string, kind domain.CatalogItemKind) error
	setSalePrice(itemID string, price float64) error
	// usedElsewhere reports whether anything but this order needs the item as
	// it is: another order, or a stock movement.
	usedElsewhere(itemID, orderID string) (bool, error)
}

func specialItemMatches(item domain.CatalogItem, kind domain.CatalogItemKind, key string) bool {
	return item.Kind == kind && specialitems.NameKey(item.Name) == key
}

// findItemForLine picks the item a hand-typed line belongs to: an active
// regular item of that name and kind, else the special one.
func findItemForLine(items []domain.CatalogItem, kind domain.CatalogItemKind, key string) *domain.CatalogItem {
	var special *domain.CatalogItem
	for i := range items {
		if !specialItemMatches(items[i], kind, key) {
			continue
		}
		if !items[i].IsSpecial && items[i].IsActive {
			return &items[i]
		}
		if items[i].IsSpecial && special == nil {
			special = &items[i]
		}
	}
	return special
}

// isStandInLine reports whether an order's only line is the one made from its
// job description because the order had a price and no items.
func isStandInLine(lines []domain.InvoiceLineItem, jobDescriptions ...string) bool {
	if len(lines) != 1 || lines[0].ID != "line-1" || lines[0].CatalogItemID != nil {
		return false
	}
	for _, description := range jobDescriptions {
		if specialitems.NameKey(description) == specialitems.NameKey(lines[0].Description) {
			return true
		}
	}
	return false
}

// linkSpecialLines puts every hand-typed line of an order being saved into the
// catalog: the line is linked to the item of the same name and kind, or to a
// new special item. prior is the order's lines before this save (nil on
// create). It returns the ids of the special items on the order, whose lines
// keep their own cost (see applyLineItemCosts).
//
// standIns are the job descriptions an order without items may have got its one
// line from (see normalizeInvoiceDraft); nobody typed that line, so it stays out.
//
// Correcting the name (or kind) of a typed line renames its special item while
// no other order uses it; otherwise the line moves to an item of its own.
func linkSpecialLines(
	catalog specialItemCatalog,
	lines, prior []domain.InvoiceLineItem,
	document *domain.BillingDocumentType,
	orderID string,
	standIns ...string,
) (map[string]bool, error) {
	special := make(map[string]bool)
	if len(lines) == 0 || isStandInLine(lines, standIns...) {
		return special, nil
	}
	priorLines := make(map[string]domain.InvoiceLineItem, len(prior))
	for _, line := range prior {
		priorLines[line.ID] = line
	}
	byID := func(id string) *domain.CatalogItem {
		items := catalog.items()
		for i := range items {
			if items[i].ID == id {
				return &items[i]
			}
		}
		return nil
	}

	for i := range lines {
		line := &lines[i]
		name := specialitems.Name(line.Description)
		key, kind := specialitems.NameKey(line.Description), specialitems.KindOf(line.Kind)
		before, existed := priorLines[line.ID]

		linked := line.CatalogItemID != nil && *line.CatalogItemID != ""
		if !linked && existed && before.CatalogItemID != nil {
			// A client that loaded the order before it was linked sends the line
			// without its link.
			if item := byID(*before.CatalogItemID); item != nil && item.IsSpecial {
				id := item.ID
				line.CatalogItemID, linked = &id, true
			}
		}

		var item *domain.CatalogItem
		if linked {
			item = byID(*line.CatalogItemID)
			if item == nil || !item.IsSpecial {
				continue
			}
			renamed := name != "" && existed && before.CatalogItemID != nil && *before.CatalogItemID == item.ID &&
				specialItemMatches(*item, specialitems.KindOf(before.Kind), specialitems.NameKey(before.Description)) &&
				!specialItemMatches(*item, kind, key)
			if renamed {
				target := findItemForLine(catalog.items(), kind, key)
				if target == nil {
					shared := false
					for j := range lines {
						other := lines[j].CatalogItemID
						shared = shared || (j != i && other != nil && *other == item.ID)
					}
					if !shared {
						var err error
						if shared, err = catalog.usedElsewhere(item.ID, orderID); err != nil {
							return nil, err
						}
					}
					if !shared {
						if err := catalog.rename(item.ID, name, kind); err != nil {
							return nil, err
						}
						target = byID(item.ID)
					}
				}
				item = target
			}
		} else {
			if name == "" {
				continue
			}
			item = findItemForLine(catalog.items(), kind, key)
		}

		if item == nil {
			created, err := catalog.create(domain.CatalogItem{
				Name:      name,
				Kind:      kind,
				Unit:      string(line.Unit),
				SalePrice: specialitems.NetPrice(*line, document, domain.DefaultTaxGroup),
				IsActive:  true,
				IsSpecial: true,
			})
			if err != nil {
				return nil, err
			}
			item = &created
		} else if item.IsSpecial && item.SalePrice == nil {
			// Saved without a price first, priced later.
			taxGroup := ""
			if item.TaxGroup != nil {
				taxGroup = *item.TaxGroup
			}
			if price := specialitems.NetPrice(*line, document, taxGroup); price != nil {
				if err := catalog.setSalePrice(item.ID, *price); err != nil {
					return nil, err
				}
			}
		}
		id := item.ID
		line.CatalogItemID = &id
		if item.IsSpecial {
			special[id] = true
		}
	}
	return special, nil
}

// sqlSpecialItemCatalog is the catalog as one order save sees it, inside that
// save's transaction. The items carry only what linkSpecialLines looks at.
type sqlSpecialItemCatalog struct {
	ctx      context.Context
	tx       *sql.Tx
	tenantID string
	loaded   []domain.CatalogItem
}

func loadSpecialItemCatalog(ctx context.Context, tx *sql.Tx, tenantID string) (*sqlSpecialItemCatalog, error) {
	rows, err := tx.QueryContext(ctx,
		`SELECT id, name, kind, sale_price, tax_group, is_active, is_special
		   FROM catalog_items WHERE tenant_id = ? ORDER BY created_at, id`, tenantID)
	if err != nil {
		return nil, fmt.Errorf("load catalog for order lines: %w", err)
	}
	defer rows.Close()
	catalog := &sqlSpecialItemCatalog{ctx: ctx, tx: tx, tenantID: tenantID}
	for rows.Next() {
		var item domain.CatalogItem
		var salePrice sql.NullFloat64
		var taxGroup sql.NullString
		var active, special int
		if err := rows.Scan(&item.ID, &item.Name, &item.Kind, &salePrice, &taxGroup, &active, &special); err != nil {
			return nil, fmt.Errorf("scan catalog for order lines: %w", err)
		}
		if salePrice.Valid {
			item.SalePrice = &salePrice.Float64
		}
		item.TaxGroup, item.IsActive, item.IsSpecial = nullStringPtr(taxGroup), active != 0, special != 0
		catalog.loaded = append(catalog.loaded, item)
	}
	return catalog, rows.Err()
}

func (c *sqlSpecialItemCatalog) items() []domain.CatalogItem { return c.loaded }

func (c *sqlSpecialItemCatalog) create(item domain.CatalogItem) (domain.CatalogItem, error) {
	item, err := normalizeCatalogItem(item)
	if err != nil {
		return item, err
	}
	now := time.Now().UTC()
	today := now.Format("2006-01-02")
	if err := writeCatalogItem(c.ctx, c.tx, c.tenantID, item, today, today, now.Format(time.RFC3339)); err != nil {
		return item, err
	}
	c.loaded = append(c.loaded, item)
	return item, nil
}

func (c *sqlSpecialItemCatalog) rename(itemID, name string, kind domain.CatalogItemKind) error {
	if _, err := c.tx.ExecContext(c.ctx,
		`UPDATE catalog_items SET name = ?, kind = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`,
		name, string(kind), time.Now().UTC().Format(time.RFC3339), itemID, c.tenantID,
	); err != nil {
		return fmt.Errorf("rename special item: %w", err)
	}
	renameLoadedItem(c.loaded, itemID, name, kind)
	return nil
}

func (c *sqlSpecialItemCatalog) setSalePrice(itemID string, price float64) error {
	now := time.Now().UTC()
	today := now.Format("2006-01-02")
	// The price in effect is in the history; the item only caches it.
	_, _, purchase, sale, _, err := currentCostRecord(c.ctx, c.tx, itemID, today)
	if err != nil || sale.Valid {
		return err
	}
	var cost *float64
	if purchase.Valid {
		cost = &purchase.Float64
	}
	if err := recordCatalogCost(c.ctx, c.tx, itemID, cost, &price, today, today); err != nil {
		return err
	}
	if _, err := c.tx.ExecContext(c.ctx,
		`UPDATE catalog_items SET sale_price = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`,
		price, now.Format(time.RFC3339), itemID, c.tenantID,
	); err != nil {
		return fmt.Errorf("price special item: %w", err)
	}
	priceLoadedItem(c.loaded, itemID, price)
	return nil
}

func renameLoadedItem(items []domain.CatalogItem, id, name string, kind domain.CatalogItemKind) {
	for i := range items {
		if items[i].ID == id {
			items[i].Name, items[i].Kind = name, kind
		}
	}
}

func priceLoadedItem(items []domain.CatalogItem, id string, price float64) {
	for i := range items {
		if items[i].ID == id {
			items[i].SalePrice = &price
		}
	}
}

func (c *sqlSpecialItemCatalog) usedElsewhere(itemID, orderID string) (bool, error) {
	encoded, err := json.Marshal(itemID)
	if err != nil {
		return false, err
	}
	var uses int
	err = c.tx.QueryRowContext(c.ctx,
		`SELECT (SELECT COUNT(*) FROM work_orders WHERE tenant_id = ? AND id <> ? AND payload LIKE ?)
		      + (SELECT COUNT(*) FROM stock_movements WHERE tenant_id = ? AND catalog_item_id = ?)`,
		c.tenantID, orderID, `%"catalogItemId":`+string(encoded)+`%`, c.tenantID, itemID,
	).Scan(&uses)
	if err != nil {
		return false, fmt.Errorf("count uses of special item: %w", err)
	}
	return uses > 0, nil
}

// fixtureSpecialItemCatalog is the FixtureStore's side; the caller holds s.mu.
type fixtureSpecialItemCatalog struct{ s *FixtureStore }

func (c fixtureSpecialItemCatalog) items() []domain.CatalogItem { return c.s.catalogItems }

func (c fixtureSpecialItemCatalog) create(item domain.CatalogItem) (domain.CatalogItem, error) {
	item, err := normalizeCatalogItem(item)
	if err == nil {
		c.s.catalogItems = append(c.s.catalogItems, item)
	}
	return item, err
}

func (c fixtureSpecialItemCatalog) rename(itemID, name string, kind domain.CatalogItemKind) error {
	renameLoadedItem(c.s.catalogItems, itemID, name, kind)
	return nil
}

func (c fixtureSpecialItemCatalog) setSalePrice(itemID string, price float64) error {
	priceLoadedItem(c.s.catalogItems, itemID, price)
	return nil
}

func (c fixtureSpecialItemCatalog) usedElsewhere(itemID, orderID string) (bool, error) {
	if c.s.hasStockMovementsLocked(itemID) {
		return true, nil
	}
	for _, order := range c.s.workOrders {
		if order.ID == orderID {
			continue
		}
		for _, line := range order.InvoiceDraft.LineItems {
			if line.CatalogItemID != nil && *line.CatalogItemID == itemID {
				return true, nil
			}
		}
	}
	return false, nil
}

// specialCatalogItemsMigration (v34) adds the special flag and puts the
// hand-typed lines of existing orders into the catalog the way saving an order
// now does: each is linked to the item of its name and kind, or to a new
// special item priced from its newest order. Nothing else on an order changes.
// Its SQL is spelled out here so that later catalog columns cannot break it.
func specialCatalogItemsMigration(ctx context.Context, db *sql.DB) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin special items migration: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx, `ALTER TABLE catalog_items ADD COLUMN is_special INTEGER NOT NULL DEFAULT 0`); err != nil {
		return fmt.Errorf("add special flag: %w", err)
	}

	catalogs := make(map[string][]domain.CatalogItem)
	rows, err := tx.QueryContext(ctx, `SELECT tenant_id, id, name, kind, is_active FROM catalog_items ORDER BY created_at, id`)
	if err != nil {
		return fmt.Errorf("read catalog: %w", err)
	}
	for rows.Next() {
		var tenantID string
		var item domain.CatalogItem
		var active int
		if err := rows.Scan(&tenantID, &item.ID, &item.Name, &item.Kind, &active); err != nil {
			rows.Close()
			return fmt.Errorf("scan catalog: %w", err)
		}
		item.IsActive = active != 0
		catalogs[tenantID] = append(catalogs[tenantID], item)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return err
	}

	type storedOrder struct {
		id, tenantID, payload string
		summary               sql.NullString
	}
	var orders []storedOrder
	rows, err = tx.QueryContext(ctx,
		`SELECT id, tenant_id, payload, summary_payload FROM work_orders ORDER BY issue_date DESC, created_at DESC, id DESC`)
	if err != nil {
		return fmt.Errorf("read work orders: %w", err)
	}
	for rows.Next() {
		var order storedOrder
		if err := rows.Scan(&order.id, &order.tenantID, &order.payload, &order.summary); err != nil {
			rows.Close()
			return fmt.Errorf("scan work order: %w", err)
		}
		orders = append(orders, order)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return err
	}

	now := time.Now().UTC()
	for _, order := range orders {
		var decoded struct {
			BillingDocumentType *domain.BillingDocumentType `json:"billingDocumentType"`
			InvoiceDraft        domain.InvoiceDraft         `json:"invoiceDraft"`
			JobDescription      string                      `json:"jobDescription"`
		}
		if err := json.Unmarshal([]byte(order.payload), &decoded); err != nil {
			return fmt.Errorf("decode work order %s: %w", order.id, err)
		}
		if isStandInLine(decoded.InvoiceDraft.LineItems, decoded.JobDescription) {
			continue
		}
		links := make(map[int]string)
		for index, line := range decoded.InvoiceDraft.LineItems {
			name := specialitems.Name(line.Description)
			if (line.CatalogItemID != nil && *line.CatalogItemID != "") || name == "" {
				continue
			}
			kind := specialitems.KindOf(line.Kind)
			if item := findItemForLine(catalogs[order.tenantID], kind, specialitems.NameKey(name)); item != nil {
				links[index] = item.ID
				continue
			}
			id, err := newCatalogID()
			if err != nil {
				return err
			}
			historyID, err := newCostHistoryID()
			if err != nil {
				return err
			}
			unit := strings.ToLower(strings.TrimSpace(string(line.Unit)))
			if unit == "" {
				unit = "kom"
			}
			price := ptrFloatValue(specialitems.NetPrice(line, decoded.BillingDocumentType, "DJ"))
			stamp := now.Format(time.RFC3339)
			if _, err := tx.ExecContext(ctx,
				`INSERT INTO catalog_items(id, tenant_id, code, name, kind, unit, sale_price, tax_group, is_active, is_special, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, 'DJ', 1, 1, ?, ?)`,
				id, order.tenantID, id, name, string(kind), unit, price, stamp, stamp,
			); err != nil {
				return fmt.Errorf("add special item: %w", err)
			}
			if _, err := tx.ExecContext(ctx,
				`INSERT INTO catalog_item_price_history(id, catalog_item_id, sale_price, effective_from, created_at)
				 VALUES (?, ?, ?, ?, ?)`,
				historyID, id, price, now.Format("2006-01-02"), stamp,
			); err != nil {
				return fmt.Errorf("add special item price: %w", err)
			}
			catalogs[order.tenantID] = append(catalogs[order.tenantID],
				domain.CatalogItem{ID: id, Name: name, Kind: kind, IsActive: true, IsSpecial: true})
			links[index] = id
		}
		if len(links) == 0 {
			continue
		}
		payload, err := linkPayloadLines(order.payload, links)
		if err != nil {
			return fmt.Errorf("link work order %s: %w", order.id, err)
		}
		if order.summary.Valid {
			if order.summary.String, err = linkPayloadLines(order.summary.String, links); err != nil {
				return fmt.Errorf("link work order %s summary: %w", order.id, err)
			}
		}
		if _, err := tx.ExecContext(ctx,
			`UPDATE work_orders SET payload = ?, summary_payload = ? WHERE id = ?`, payload, order.summary, order.id,
		); err != nil {
			return fmt.Errorf("save work order %s: %w", order.id, err)
		}
	}

	// Recorded in the same transaction, so a crash cannot leave the column
	// added without the version.
	if _, err := tx.ExecContext(ctx, `INSERT INTO schema_migrations(version) VALUES (?)`, 34); err != nil {
		return fmt.Errorf("record special items migration: %w", err)
	}
	return tx.Commit()
}

// linkPayloadLines sets catalogItemId on the given lines of a stored order and
// keeps every other value as it was.
func linkPayloadLines(payload string, links map[int]string) (string, error) {
	var order map[string]json.RawMessage
	if err := json.Unmarshal([]byte(payload), &order); err != nil {
		return "", err
	}
	var draft map[string]json.RawMessage
	if err := json.Unmarshal(order["invoiceDraft"], &draft); err != nil {
		return "", err
	}
	var lines []map[string]json.RawMessage
	if err := json.Unmarshal(draft["lineItems"], &lines); err != nil {
		return "", err
	}
	for index, id := range links {
		if index >= len(lines) {
			return "", fmt.Errorf("line %d is missing", index)
		}
		encoded, err := json.Marshal(id)
		if err != nil {
			return "", err
		}
		lines[index]["catalogItemId"] = encoded
	}
	var err error
	if draft["lineItems"], err = json.Marshal(lines); err != nil {
		return "", err
	}
	if order["invoiceDraft"], err = json.Marshal(draft); err != nil {
		return "", err
	}
	encoded, err := json.Marshal(order)
	return string(encoded), err
}
