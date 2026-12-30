package api

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/LosBobes/iris/iris-api/internal/domain"
	"github.com/LosBobes/iris/iris-api/internal/specialitems"
	"github.com/LosBobes/iris/iris-api/internal/store"
)

const (
	defaultSpecialItemLimit = 50
	maxSpecialItemLimit     = 200
)

// specialItemGroups loads the caller's special items, most recently used first,
// without cost figures unless the caller is an admin.
func (s *Server) specialItemGroups(r *http.Request) ([]domain.SpecialItemDetail, error) {
	orders, err := s.store.WorkOrders(r.Context(), store.WorkOrderListQuery{Summary: true})
	if err != nil {
		return nil, err
	}
	groups := specialitems.Group(orders.Items)
	if !isAdmin(r) {
		for i := range groups {
			specialitems.StripCost(&groups[i])
		}
	}
	return groups, nil
}

// handleSpecialItems lists the special (ad-hoc) items used on work orders.
func (s *Server) handleSpecialItems(w http.ResponseWriter, r *http.Request) {
	values := r.URL.Query()
	kind, ok := specialItemKind(w, r, values.Get("kind"), false)
	if !ok {
		return
	}
	limit, _ := strconv.Atoi(values.Get("limit"))
	if limit <= 0 {
		limit = defaultSpecialItemLimit
	}
	limit = min(limit, maxSpecialItemLimit)
	offset, _ := strconv.Atoi(values.Get("offset"))
	offset = max(offset, 0)

	groups, err := s.specialItemGroups(r)
	if err != nil {
		writeServerError(w, r, err)
		return
	}
	search := store.FoldSearchText(strings.TrimSpace(values.Get("q")))
	matched := make([]domain.SpecialItem, 0, len(groups))
	for _, group := range groups {
		if kind != "" && group.Item.Kind != kind {
			continue
		}
		if search != "" && !strings.Contains(store.FoldSearchText(group.Item.Name), search) {
			continue
		}
		matched = append(matched, group.Item)
	}
	total := len(matched)
	start := min(offset, total)
	end := min(start+limit, total)
	writeJSON(w, http.StatusOK, domain.SpecialItemListResult{Items: matched[start:end], Total: total})
}

// handleSpecialItemUses returns one special item, addressed by kind and name,
// with the work-order lines that use it.
func (s *Server) handleSpecialItemUses(w http.ResponseWriter, r *http.Request) {
	values := r.URL.Query()
	kind, ok := specialItemKind(w, r, values.Get("kind"), true)
	if !ok {
		return
	}
	name := specialitems.NameKey(values.Get("name"))
	groups, err := s.specialItemGroups(r)
	if err != nil {
		writeServerError(w, r, err)
		return
	}
	for _, group := range groups {
		if group.Item.Kind == kind && specialitems.NameKey(group.Item.Name) == name {
			writeJSON(w, http.StatusOK, group)
			return
		}
	}
	writeAPIError(w, r, http.StatusNotFound, "Posebna stavka nije pronađena.", nil)
}

func specialItemKind(w http.ResponseWriter, r *http.Request, raw string, required bool) (domain.InvoiceLineItemKind, bool) {
	kind := domain.InvoiceLineItemKind(raw)
	if kind == domain.InvoiceLineItemKindService || kind == domain.InvoiceLineItemKindGoods || (kind == "" && !required) {
		return kind, true
	}
	writeAPIError(w, r, http.StatusBadRequest, "Neispravna vrsta stavke.", nil)
	return "", false
}
