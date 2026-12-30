import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronRight, Loader2 } from "lucide-react";
import { Pager } from "@/components/Pager";
import { formatCatalogPrice } from "@/lib/catalog";
import { formatActionError } from "@/lib/errors";
import { queryKeys } from "@/lib/query-client";
import { specialItemPath } from "@/lib/special-items";
import { formatWorkOrderDate } from "@/shared/utils/work-orders";

const PAGE_SIZE = 25;

/** The "Posebne stavke" tab: ad-hoc order lines, one row per name. */
export function SpecialItemsList({
  search,
  isAdmin,
}: {
  search: string;
  isAdmin: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  // A new search starts from the first page.
  const [paging, setPaging] = useState({ search, page: 0 });
  const page = paging.search === search ? paging.page : 0;
  const query = { q: search || undefined, limit: PAGE_SIZE, offset: page * PAGE_SIZE };
  const { data, error, isPending } = useQuery({
    queryKey: queryKeys.specialItemList(query),
    queryFn: () => window.api.getSpecialItems(query),
    placeholderData: keepPreviousData,
  });
  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <section className="min-w-0 border border-border bg-card">
      <div className="flex items-center justify-between gap-4 border-b border-border px-4 py-3">
        <span className="text-[12px] text-[color:var(--iris-ink-soft)]">
          {t("catalog.special.hint")}
        </span>
        <span className="shrink-0 text-[11px] text-[color:var(--iris-ink-soft)]">
          {data ? t("catalog.totalCount", { count: total }) : ""}
        </span>
      </div>
      {error ? (
        <div role="alert" className="px-4 py-10 text-center text-[12px] text-destructive">
          {formatActionError(t("catalog.special.loadError"), error)}
        </div>
      ) : isPending ? (
        <div className="flex items-center justify-center py-16 text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" />
          {t("catalog.detail.loading")}
        </div>
      ) : items.length === 0 ? (
        <div className="px-4 py-10 text-center text-[12px] text-[color:var(--iris-ink-mute)]">
          {search ? t("catalog.emptyFilters") : t("catalog.special.empty")}
        </div>
      ) : (
        <ul className="divide-y divide-[color:var(--iris-border-soft)]">
          {items.map((item) => (
            <li key={`${item.kind}:${item.name}`}>
              <Link
                to={specialItemPath(item.kind, item.name)!}
                className="iris-focusable flex items-center justify-between gap-4 px-4 py-3 hover:bg-[color:var(--iris-accent)]/10"
              >
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-[13px] text-foreground">{item.name}</span>
                    <span className="shrink-0 border border-border px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-[color:var(--iris-ink-soft)]">
                      {t(`workOrders.lineKind.${item.kind}`)}
                    </span>
                    {isAdmin && Boolean(item.uncostedLines) && (
                      <span className="shrink-0 text-[11px] text-[color:var(--iris-accent)]">
                        {t("catalog.special.uncosted", { count: item.uncostedLines ?? 0 })}
                      </span>
                    )}
                  </span>
                  <span className="tnum block text-[11px] text-[color:var(--iris-ink-soft)]">
                    {[
                      t("catalog.special.ordersCount", { count: item.orderCount }),
                      formatCatalogPrice(item.lastUnitPrice),
                      formatWorkOrderDate(item.lastUsedOn),
                    ].join(" · ")}
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-[color:var(--iris-ink-mute)]" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {total > 0 && (
        <Pager
          page={page}
          totalPages={totalPages}
          total={total}
          pageSize={PAGE_SIZE}
          onPrev={() => setPaging({ search, page: Math.max(0, page - 1) })}
          onNext={() => setPaging({ search, page: Math.min(totalPages - 1, page + 1) })}
        />
      )}
    </section>
  );
}
