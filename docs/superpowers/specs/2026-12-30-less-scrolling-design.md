# Less scrolling, quick cost entry, Cenovnik and special items

Approved in conversation on 2026-12-30.

## Why

Admins open "Čeka unos troška" for one thing, typing a cost, and get sent to a
read-only order. The edit form is almost four screens long with Save under the
print preview (at the very bottom on phones). Special items have no page of
their own, and "Katalog" is less intuitive than "Cenovnik".

## Approaches

- **Special items derived from work-order lines (picked):** nothing new to
  store or migrate, never out of step with the orders. Costs a scan of orders.
- A stored `special_items` table: faster reads, but a second truth to sync.
- Special items kept in the catalog under a flag: pollutes pickers and cleanup.

Special items used to be moved into the catalog automatically when an admin
priced them. The owner chose that they **stay special** until an admin moves
them with "Dodaj u cenovnik".

## Design

1. `/cost-review` is the cost table itself, focus in the first empty cost,
   Enter goes to the next, Save always visible. `/cost-review/bulk` redirects.
   The order's "Čeka unos troška" badge opens a dialog with only that order's
   uncosted lines.
2. "Katalog" reads "Cenovnik" in the app and its documentation. Routes, code
   names and API paths keep `catalog`. The public landing page is unchanged.
3. Cenovnik has a "Posebne stavke" tab: special lines grouped by kind and name
   (bold markers, case and spacing ignored). A page per item lists its orders,
   quantities and prices. Cost and profit are admin only, enforced by the API.
   Special lines on an order link there.
4. "Dodaj u cenovnik" (admin) creates the item, or reuses the one of the same
   name and kind, and links the lines on existing orders to it. Prices on those
   orders do not change.
5. New/edit order: a sticky bar with number, client, total, section links,
   Cancel and Save. Field order is unchanged. Client, priority, document and
   notes collapse to a one-line summary when editing; a section with an error
   opens by itself.
6. Order page: status, deadline and number are not repeated, so items show
   without scrolling; the main buttons stay at the top.

Cancelled orders are listed under a special item but left out of its totals.

## Left to the builder

Exact spacing, summary wording, and how the collapsed rows look.
