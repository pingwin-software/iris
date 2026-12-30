import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { ChevronRight, Loader2, Plus, Search, Trash2 } from "lucide-react";
import { Pager } from "@/components/Pager";
import { Tabs, type TabItem } from "@/components/ui/tabs";
import { CatalogCleanupDialog } from "@/components/Catalog/CatalogCleanupDialog";
import { useAuth } from "@/hooks/useAuth";
import { useOrganization } from "@/hooks/useOrganization";
import { useCatalogItems } from "@/hooks/useCatalogItems";
import { formatCatalogPrice, itemKindLabel } from "@/lib/catalog";
import { formatStockQuantity } from "@/lib/stock/format";
import type { CatalogItemKind, CatalogItemQuery } from "@/types/catalog";

type CatalogTab = "all" | CatalogItemKind | `special-${CatalogItemKind}`;

/** What each tab lists; regular and special items have tabs of their own. */
const TAB_FILTERS: Record<CatalogTab, Pick<CatalogItemQuery, "kind" | "special">> = {
  service: { kind: "service", special: false },
  article: { kind: "article", special: false },
  "special-service": { kind: "service", special: true },
  "special-article": { kind: "article", special: true },
  all: {},
};

const CATALOG_PAGE_SIZE = 25;

function CatalogPage(): React.JSX.Element {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const { modules } = useOrganization();
  const isAdmin = currentUser.role === "admin";

  const tabs: TabItem<CatalogTab>[] = [
    { value: "service", label: t("catalog.tabService") },
    { value: "article", label: t("catalog.tabArticle") },
    { value: "special-service", label: t("catalog.tabSpecialService") },
    { value: "special-article", label: t("catalog.tabSpecialArticle") },
    { value: "all", label: t("catalog.tabAll") },
  ];

  // The tab lives in the URL, so Back from an item returns to the same list.
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = tabs.find(({ value }) => value === searchParams.get("tab"))?.value ?? "all";
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const query = useMemo(
    () => ({
      ...TAB_FILTERS[tab],
      q: search.trim() || undefined,
      limit: CATALOG_PAGE_SIZE,
      offset: page * CATALOG_PAGE_SIZE,
    }),
    [tab, search, page],
  );
  const { items, total, loading, reload } = useCatalogItems(query);
  const totalPages = Math.max(1, Math.ceil(total / CATALOG_PAGE_SIZE));

  // Admin-only maintenance: the cleanup dialog owns the scope (which kinds, which
  // missing price) and the confirmation listing what will go; the page only opens
  // it and refreshes afterwards.
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const handleCleanupDone = useCallback(
    async (deleted: number) => {
      toast.success(t("catalog.cleanup.done", { count: deleted }));
      // Deleting rows can leave the current page past the end; snap back.
      setPage(0);
      await reload();
    },
    [reload, t],
  );

  // Any filter/search change resets to the first page.
  const changeTab = useCallback(
    (next: CatalogTab) => {
      setSearchParams(next === "all" ? {} : { tab: next }, { replace: true });
      setPage(0);
    },
    [setSearchParams],
  );
  const changeSearch = useCallback((next: string) => {
    setSearch(next);
    setPage(0);
  }, []);

  return (
    <>
      <div className="space-y-8">
        <div className="animate-iris-enter flex flex-wrap items-end justify-between gap-4 border-b border-border px-5 pt-5 pb-4 sm:px-8 lg:px-10">
          <div>
            <h1 className="text-[24px] font-normal tracking-[-0.5px] text-foreground">
              {t("catalog.title")}
            </h1>
            <div className="mt-1 text-[12px] text-[color:var(--iris-ink-soft)]">
              {isAdmin
                ? t("catalog.adminSubtitle")
                : t("catalog.operatorSubtitle")}
            </div>
          </div>
          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setCleanupOpen(true)}
                className="iris-focusable iris-press inline-flex items-center gap-2 border border-border px-4 py-2 text-[12px] font-medium text-[color:var(--iris-ink-soft)] hover:border-destructive/50 hover:text-destructive"
              >
                <Trash2 className="h-4 w-4" />
                {t("catalog.cleanup.button")}
              </button>
              <button
                type="button"
                onClick={() => navigate("/catalog/new")}
                className="iris-focusable iris-press inline-flex items-center gap-2 bg-foreground px-4 py-2 text-[12px] font-medium text-background hover:bg-foreground/90"
              >
                <Plus className="h-4 w-4" />
                {t("catalog.newItem")}
              </button>
            </div>
          )}
        </div>

        <div className="space-y-4 px-5 pb-8 sm:px-8">
          <div className="flex flex-wrap items-center gap-3">
            <Tabs
              tabs={tabs}
              value={tab}
              onValueChange={changeTab}
              className="flex-wrap"
              aria-label={t("catalog.filterAria")}
            />
            <div className="relative ml-auto min-w-[220px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--iris-ink-mute)]" />
              <input
                value={search}
                onChange={(event) => changeSearch(event.target.value)}
                placeholder={t("catalog.searchPlaceholder")}
                className="block w-full border border-border bg-background py-2 pl-8 pr-2 text-[13px] text-foreground"
              />
            </div>
          </div>

          <section className="min-w-0 border border-border bg-card">
            <div className="flex items-center justify-between border-b border-border px-4 py-3 text-[13px] font-medium">
              <span>{t("catalog.items")}</span>
              <span className="text-[11px] font-normal text-[color:var(--iris-ink-soft)]">
                {loading ? "" : t("catalog.totalCount", { count: total })}
              </span>
            </div>
            {loading ? (
              <div className="flex items-center justify-center py-16 text-sm text-muted-foreground">
                <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                {t("catalog.loading")}
              </div>
            ) : items.length === 0 ? (
              <div className="px-4 py-10 text-center text-[12px] text-[color:var(--iris-ink-mute)]">
                {!search && tab.startsWith("special-")
                  ? t("catalog.emptySpecial")
                  : search || tab !== "all"
                    ? t("catalog.emptyFilters")
                    : isAdmin
                      ? t("catalog.emptyAdmin")
                      : t("catalog.empty")}
              </div>
            ) : (
              <ul className="divide-y divide-[color:var(--iris-border-soft)]">
                {items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => navigate(`/catalog/${encodeURIComponent(item.id)}`)}
                      className="iris-focusable flex w-full items-center justify-between gap-4 px-4 py-3 text-left hover:bg-[color:var(--iris-accent)]/10"
                    >
                      <span className="min-w-0">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-[13px] text-foreground">
                            {item.name}
                          </span>
                          <span className="shrink-0 border border-border px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-[color:var(--iris-ink-soft)]">
                            {itemKindLabel(item)}
                          </span>
                          {!item.isActive && (
                            <span className="shrink-0 text-[10px] uppercase tracking-wide text-[color:var(--iris-status-cancelled)]">
                              {t("catalog.inactive")}
                            </span>
                          )}
                        </span>
                        <span className="block truncate text-[11px] text-[color:var(--iris-ink-soft)]">
                          {/* Sale price (prodajna cena) is what the shop charges,
                              so it is listed for every role; the cost is
                              admin-only and the API withholds it. */}
                          {[
                            item.code,
                            item.unit,
                            formatCatalogPrice(item.salePrice),
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                        {/* Warehouse stock is tracked for articles only. */}
                        {modules.stock && item.kind === "article" && !(item.isSpecial && item.stockOnHand === 0) && typeof item.stockOnHand === "number" && (
                          <span
                            data-testid="catalog-stock"
                            className={
                              item.stockOnHand < 0
                                ? "block truncate text-[11px] text-destructive"
                                : "block truncate text-[11px] text-[color:var(--iris-ink-soft)]"
                            }
                          >
                            {t("catalog.onStock", {
                              qty: formatStockQuantity(item.stockOnHand, item.unit),
                            })}
                          </span>
                        )}
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-[color:var(--iris-ink-mute)]" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {!loading && total > 0 && (
              <Pager
                page={page}
                totalPages={totalPages}
                total={total}
                pageSize={CATALOG_PAGE_SIZE}
                onPrev={() => setPage((p) => Math.max(0, p - 1))}
                onNext={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              />
            )}
          </section>
        </div>
      </div>

      <CatalogCleanupDialog
        open={cleanupOpen}
        onOpenChange={setCleanupOpen}
        onDeleted={(deleted) => void handleCleanupDone(deleted)}
        onError={(message) => toast.error(message)}
      />
    </>
  );
}

export default CatalogPage;
