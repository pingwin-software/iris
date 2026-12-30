# Less Scrolling Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox syntax.

> The special-items parts below (Tasks 1 and 2, "no migration") were replaced the same day: see D-034.

**Goal:** Cut scrolling in everyday work and give special items a home.

**Architecture:** A read-only `/special-items` API aggregates ad-hoc lines from work orders. The web gets shared cost-entry helpers, a special-items tab and page, a sticky form bar and collapsible sections.

**Tech Stack:** Go + chi, React 19, TanStack Query, react-hook-form, Vitest.

**Spec:** docs/superpowers/specs/2026-12-30-less-scrolling-design.md

## Global Constraints

- UI in Serbian (sr-Latn) with an English twin; code in English.
- Operators never receive cost or profit.
- No migration, no new mutating route.

## Review Focus

- Invalid cost text ("12a") must not save a half-typed number.
- The same name with bold, other case or extra spaces is one item.
- Names with `/`, `%` or `&` must open the right page.
- Moving an item must not change prices on existing orders.
- An error inside a collapsed section must become visible.

### Task 1: Special items API
Files: `openapi.yaml`, `internal/domain/special_items.go`, `internal/api/special_items.go`, tests beside it.
Produces: `GET /special-items?q&kind&limit&offset`, `GET /special-items/uses?name&kind`.
- [x] Failing tests: grouping, search, paging, operator redaction, tenant scope, 404.
- [x] Implement; `go test ./internal/domain ./internal/api`.

### Task 2: Special items on the web
Files: `types/special-items.ts`, `lib/special-items.ts`, api client, fixture api, `pages/SpecialItemPage.tsx`, `CatalogPage.tsx`, `lib/work-orders/catalog-price-sync.ts`.
Produces: `specialItemPath(kind, name)`, `moveSpecialItemToCatalog(...)`.
- [x] Tests: aggregation twin, moving links lines and keeps prices, saving an order no longer creates catalog items.

### Task 3: Cost entry
Files: `lib/work-orders/bulk-cost.ts` (`parseCost`), `pages/CostReviewPage.tsx`, `components/WorkOrders/CostEntryDialog.tsx`, `App.tsx`.
- [x] Tests: focus, Enter, invalid text, redirect, dialog saves only its order.

### Task 4: Order form and order page
Files: `WorkOrderForm.tsx`, edit/create/detail pages.
- [x] Tests: bar saves, sections collapse on edit, an error opens its section.

### Task 5: Cenovnik wording, docs, what's new, changeset
- [x] Rename, update chapters/glossary/decisions, add entries, run all checks, check in a browser.
