# Iris Web — frontend guidance

Scope: everything under `apps/web/`. Vite 8 + React 19 + TypeScript ~6 +
Tailwind v4 browser client. Start with [README.md](README.md).

## Runtime modes

`src/lib/web-api.ts` installs the `window.api` shape feature code calls, so it
stays transport-agnostic:

- `VITE_IRIS_API_MODE=http` → `src/lib/api-client.ts` → `fetch` with
  `credentials: 'include'` against `iris-api`.
- `VITE_IRIS_API_MODE=fixtures` (dev only) → in-memory stateful store seeded from
  `src/fixtures/`.

Source app data through `window.api.*` (or the hooks that wrap it). Don't scatter
raw `fetch()` calls through components — the transport choice lives in
`src/lib/`. Env config: `.env.example`, `.env.development` (checked-in dev
defaults); production values come from server-local `.env.production` or shell
vars and must not be committed.

## Architecture & conventions

- Feature-based folders under `src/components/<Feature>/`; shadcn primitives in
  `src/components/ui/` — reuse before adding new ones.
- Data hooks in `src/hooks/` (`useAuth`, `useWorkOrders`, `useDashboardData`).
  Separate data fetching (hooks) from presentation (components).
- **Client cache:** TanStack Query (`src/lib/query-client.ts`, provider in
  `main.tsx`). Work-order list/detail, enum values, catalog items and settings
  are queries (30 s stale for lists, 5 min for reference data). Successful
  `window.api` mutations invalidate the affected roots automatically via
  `withQueryInvalidation` — register a new mutating method in its
  `INVALIDATIONS` map. The cache is cleared on login/logout/session expiry
  (tenant-scoped data), and those session changes (plus impersonation start)
  are broadcast to the other tabs (`lib/auth-broadcast.ts`, `iris-auth`
  BroadcastChannel or a `storage` event), which clear their cache and re-check
  the session. The work-order detail query always refetches on mount (cached
  copy shown meanwhile). Tests: `src/test/query.tsx`
  (`renderWithQueryClient`, `renderHookWithQueryClient`).
- **Work-order list** is filtered, sorted and paged by the API (`GET /work-orders`,
  default 50 / max 200 per page; `GET /work-orders/export.csv` for the export).
  `src/lib/work-orders/list-query.ts` is the fixture-mode twin of the Go query
  (`iris-api/internal/store/work_order_list.go`) — keep them in sync.
- Pages/routes in `src/pages/` (incl. `PublicWorkOrderPage`, `CustomersPage`);
  routing via `react-router-dom`.
- Domain types in `src/types/work-order.ts` — a contract-sync point with
  `iris-api/openapi.yaml`. See the contract-sync rule in the root
  [CLAUDE.md](../../CLAUDE.md).
- **Work-order form layout**: `WorkOrderFormBar` (sticky: number, client, total, section links, cancel, save)
  and `FormSection` (foldable). A folded section only hides its fields, so they stay mounted and validated; a
  refused save opens every section with an error (`data-invalid`). Editing starts with client, priority,
  document and notes folded. A new field needs `FieldShell` `error=` or its section will not open.
- **Cost entry**: `/cost-review` is the entry table itself, and `CostEntryDialog` does the same for one order
  (the tag on the order page). Both use `hooks/useCostEntry.ts`, `CostField` and `parseCost`.
- Shop-wide **organization settings** (`src/types/settings.ts`) flow through
  `src/contexts/OrganizationContext.ts` (firm name, print layout and its derived PDF sections, billing/priority
  defaults, shipping-options toggle). Gate dependent form fields/columns/filters on
  them — use the `add-settings-flag` skill.
- The work-order form takes a per-order **edit lock** via `useWorkOrderEditLock`
  (heartbeat every 30 s, fails open; form goes read-only only when another operator
  holds it). Login requires an **organization slug** alongside username + password.
- Dashboard analytics are computed server-side by `GET /dashboard`
  (`iris-api/internal/dashboard`); `useDashboardData` calls
  `window.api.getDashboard`. `src/lib/dashboard/` (`aggregations.ts`, `profit.ts`,
  `build.ts`) is the TypeScript reference implementation that fixture mode serves —
  keep it behaviorally identical to the Go port when changing either. Shapes live in
  `src/types/dashboard.ts` (contract-sync with the `Dashboard*` OpenAPI schemas).
- **Magacin (warehouse stock)**: `src/types/stock.ts` (contract-sync with the `Stock*`
  schemas), pages `StockPage` (`/stock`) and `StockHistoryPage` (`/stock/:catalogItemId`).
  Posting math lives in pure `src/lib/stock/posting.ts`; fixture mode keeps a real ledger
  (`src/lib/stock/fixture-store.ts`) that posts automatically when a work-order process is
  saved. Process item nodes link to catalog articles (`catalogItemId`); backoffice template
  editing (platform session) skips linking and live stock.
- **Optional modules** (`OrganizationModules`, both off by default, switched only by Backoffice
  superadmins via `setPlatformTenantModules`; "Procesi rada" requires "Magacin"):
  read `modules.processes` / `modules.stock` from `useOrganization()` (effective values, defaults
  off). Disabled routes render `ModuleGate` ("Modul nije uključen"); never fire requests to a
  disabled module's endpoints (the API answers 403). Fixture mode: `createFixtureApi({ modules })`
  or Backoffice (`/backoffice`, operater / operater-demo) → Organizacije → Moduli. Tests use
  `src/test/modules.tsx` (`WithModules`).
- **Prisustvo** (D-027, module `attendance`, no requirements): `/attendance` page
  (`pages/AttendancePage.tsx`, `components/attendance/`), nav "Prisustvo" for everyone, hook
  `hooks/useAttendance.ts`, keys `attendanceKeys` (root `['attendance']`). Fixture mode keeps it in the
  planning fixture store (the planner reads its overrides) behind `ATTENDANCE_DISABLED_MESSAGE`.
- **Planiranje** (D-026, third module `planning`, requires `processes` and `attendance`): contract types in
  `src/types/planning.ts`; `window.api` methods `listMachineTypes` … `getPlanningForecast`; query keys in
  `src/lib/planning/query-keys.ts` (all under `['planning']`, invalidations in `query-client.ts`). Fixture mode:
  `src/lib/planning/fixture-store.ts` (seeded machines, in-memory plans, 403 `PLANNING_DISABLED_MESSAGE` when off) on
  top of `fixture-planner.ts`, a pure TS twin of `iris-api/internal/planner` (keep rules in sync). Nav "Planiranje"
  (admins) and "Moj red" (everyone) and the step fields in the process inspector (machine type, crew, times) show
  only while `useOrganization().modules.planning` is on; the Backoffice template editor never shows them.
  The printable dispatch list ("Štampaj raspored", D-028) is `/planning/print?date=&to=&by=machine|person&source=`
  (`pages/PlanningPrintPage.tsx`, rendered outside the app shell; grouping in pure `lib/planning/dispatch.ts`,
  sheets in `components/planning/DispatchList.tsx`, print rules `dispatch-print-*` in `main.css`).
- **Print layout** (D-031): `WorkOrderPrintSheet` draws the built-in sheet, or one box per block when
  `useOrganization().printLayout` (or its `layout` prop, which the editor uses for its draft) is set; rules in
  `lib/print-layout.ts` (twin of the API's `internal/printlayout`), grid CSS in the marked `print-grid`
  section of `main.css` (kept identical to the PDF template's). The sheet's rules are **not** inside
  `@media print` (only the page-level ones are): the sheet is hidden on screen unless it gets `screen`,
  so its text fit also runs when the print styles apply. A block that still does not fit gets `data-overflow`
  (its marker shows) and, outside the editor's preview, a copy on a continuation page rendered from state;
  Stavke hide the rows that do not fit (`splitItemRows`, on the built-in sheet too) and print them there. A tick is
  the drawn `PrintCross` (the PDF's `cross` template), never a typed letter: font metrics put a letter off centre;
  the print rules turn the app shell around a printed sheet into plain blocks (`:has`), or the shell would
  clip the print to one page. **Editor**: `/settings/print-layout`
  (`pages/PrintLayoutPage.tsx`, admins, desktop; card `settings/PrintLayoutSettings.tsx` replaced the PDF
  sections list). `components/print-layout/PrintLayoutCanvas.tsx` shows the real sheet scaled, under
  handles on the same grid; every change comes from the pure engine `lib/print-layout-editor.ts`
  (move / resize / remove / add return a valid layout or `null`; a moved block trades places with what
  it got past the middle of, otherwise blocks in the way keep what is not covered, and only what cannot
  be trimmed is relocated, never under half its size; keyboard steps trade at once (`stepPast`); undo
  history). The page reads `GET /settings` itself and stays read-only until it has them; handles render
  in spec order so a dragged one never moves in the DOM (it would lose pointer capture), samples from `lib/print-layout-samples.ts`. A new block needs a spec (both
  twins), a `block-<id>` template on both sides, a name under `settings.printLayout.blocks` and, if
  optional data can go missing, a line in `unprintedBlocks`.
- **Landing page** (`/home`, public, outside the auth gate next to the public tracking route):
  `pages/HomePage.tsx` composes `components/home/` (the hero's live work order, status explorer, feature cards with looping SVG scenes `FeatureScene` + `feature-scenes.css` (paused off screen, finished frame under reduced motion),
  module playground, price list `PricingPlans` (data in `lib/home/pricing.json`, shared with the downloadable
  `public/cenovnik-iris.pdf`: after a price change run `node scripts/generate-price-list.mjs`, a test fails until you do), FAQ, scroll spy) over the pure helper
  `lib/home/modules.ts` (mirrors the app's module-dependency rules; keep them in step). Serbian only
  (no i18n keys), written with the `srpski-prirodno` skill: professional register, „mi“ for us and a
  formal, capitalized „Vi“ for the reader, short descriptions with nothing self-evident. No API calls. Its call to action goes to
  the sign-in (or into the app when `signedIn`); the contact address has a built-in default,
  overridable with `VITE_HOME_CONTACT_EMAIL`. When a feature new clients should hear about ships,
  add it there too.
- **Regulations guide** (`/home/propisi`, `/home/propisi/:slug`, public, linked from the landing FAQ and
  footer): `pages/RegulationsPage.tsx` renders the Serbian Markdown in `docs/drzavne-integracije/`
  (bundled via the `@regulation-docs` alias, `lib/regulations/documents.ts`; react-markdown + remark-gfm,
  lazy route only). Sections fenced `<!-- interno -->` … `<!-- /interno -->` are team notes and are stripped;
  the tests fail if issue numbers or the pilot organization leak, or an in-document anchor breaks. The
  Dockerfile copies the docs into the web build stage.
- **Dokumentacija** (`/docs`, `/docs/:chapterId`, nav for everyone): `pages/DocsPage.tsx` over
  `components/docs/` — chapters in `chapters.tsx` (long-form Serbian only; just the page chrome is in
  i18n), inline SVG diagrams in `diagrams.tsx` built from `diagram-kit.tsx` (theme CSS variables, no
  palette of their own), searchable `Glossary.tsx`. When a feature changes behavior users see, update its
  chapter, diagram and glossary entry in the same PR.
- **Holiday decorations** (`lib/holiday.ts`, `components/holiday/`): 24 December through 14 January by the
  device's clock, a Santa hat on `IrisMark` where it is `festive` (the app shell and the organization picker, never
  a public page), lights along the top of the shell, snow behind the sign-in and one flurry per page load. Never
  printed, no snow under reduced motion; the switch (`HolidaySetting`, `iris.holidayDecorations`) is in the Theme card
  in season only. To see it out of season, change the device's date.
- Forms: `react-hook-form` + `zod` (`src/lib/work-orders/validation.ts`).
- Visible UI text and messages in Serbian (`sr-Latn`); code/tests in English.
- Dates: `YYYY-MM-DD` stored, `DD.MM.YYYY` displayed (`src/lib/i18n-date.ts`).

## Testing

- Vitest; tests colocated as `*.test.ts(x)`.
- Stub the API surface with `vi.stubGlobal('api', { method: vi.fn() })`.
- Tests written in English.

## Commands

```bash
npm install && npm run dev    # :5173
npm run lint && npm test && npm run build
npm run preview               # preview production build
```

## Pitfalls

- Authorization gating here is UI-only (`role === 'admin'`) — not a security
  boundary; the API enforces it.
