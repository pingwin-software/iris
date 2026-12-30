import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { MoveToCatalogDialog } from "@/components/Catalog/MoveToCatalogDialog";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { CostEntryDialog } from "@/components/WorkOrders/CostEntryDialog";
import { useAuth } from "@/hooks/useAuth";
import { formatCatalogPrice } from "@/lib/catalog";
import { formatActionError } from "@/lib/errors";
import { queryKeys } from "@/lib/query-client";
import type { MoveToCatalogResult } from "@/lib/special-items";
import { formatWorkOrderDate, getWorkOrderStatusLabel } from "@/shared/utils/work-orders";
import type { WorkOrder } from "@/types/work-order";

/** One special (ad-hoc) item: where it was used, at what quantity and price. */
function SpecialItemPage(): React.JSX.Element {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const isAdmin = currentUser.role === "admin";
  const [params] = useSearchParams();
  const kind = params.get("kind") === "goods" ? "goods" : "service";
  const name = params.get("name") ?? "";
  const { data, error, isPending } = useQuery({
    queryKey: queryKeys.specialItem(kind, name),
    queryFn: () => window.api.getSpecialItemUses(kind, name),
  });
  const [moving, setMoving] = useState(false);
  const [costOrder, setCostOrder] = useState<WorkOrder | null>(null);

  const openCost = async (orderId: string): Promise<void> => {
    try {
      const order = await window.api.getWorkOrderById(orderId);
      if (order) setCostOrder(order);
      else toast.error(t("workOrders.toast.notFound"));
    } catch (loadError) {
      toast.error(formatActionError(t("workOrders.detail.loadError"), loadError));
    }
  };

  const handleMoved = ({ item, failed }: MoveToCatalogResult): void => {
    setMoving(false);
    if (failed.length > 0) {
      toast.error(t("catalog.special.moveFailed", { orders: failed.join(", ") }));
      return;
    }
    toast.success(t("catalog.special.moved", { name: item.name }));
    navigate(`/catalog/${encodeURIComponent(item.id)}`, { replace: true });
  };

  const back = (
    <Link
      to="/catalog?tab=special"
      className="iris-focusable inline-flex items-center gap-1.5 text-[11px] text-[color:var(--iris-ink-mute)] hover:text-foreground"
    >
      <ArrowLeft className="h-3 w-3" />
      {t("catalog.special.back")}
    </Link>
  );

  if (!data) {
    return (
      <div className="space-y-6 px-5 pt-5 sm:px-8 lg:px-10">
        {back}
        {isPending ? (
          <div className="flex items-center justify-center py-16 text-sm text-muted-foreground">
            <Loader2 className="mr-2 h-5 w-5 animate-spin" />
            {t("catalog.detail.loading")}
          </div>
        ) : (
          <p role="alert" className="text-[13px] text-[color:var(--iris-ink-soft)]">
            {error
              ? formatActionError(t("catalog.special.loadError"), error)
              : t("catalog.special.notFound")}
          </p>
        )}
      </div>
    );
  }

  const { item, uses } = data;
  const facts: Array<[string, string]> = [
    [t("catalog.special.orders"), String(item.orderCount)],
    [t("catalog.special.lastPrice"), `${formatCatalogPrice(item.lastUnitPrice)} / ${item.unit}`],
    [t("catalog.special.lastUsed"), formatWorkOrderDate(item.lastUsedOn)],
    [t("catalog.special.revenue"), formatCatalogPrice(item.revenue)],
  ];
  if (isAdmin) {
    facts.push(
      [t("catalog.special.lastCost"), formatCatalogPrice(item.lastUnitCost)],
      [t("catalog.special.profit"), item.uncostedLines === uses.length ? "—" : formatCatalogPrice(item.profit)],
    );
  }

  return (
    <>
      <div className="animate-iris-enter border-b border-border px-5 pt-5 pb-4 sm:px-8 lg:px-10">
        {back}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[24px] font-normal tracking-[-0.5px] text-foreground">{item.name}</h1>
            <div className="text-[12px] text-[color:var(--iris-ink-soft)]">
              {t("catalog.special.tab")} · {t(`workOrders.lineKind.${item.kind}`)}
              {isAdmin && Boolean(item.uncostedLines) && (
                <span className="text-[color:var(--iris-accent)]">
                  {" · "}
                  {t("catalog.special.uncosted", { count: item.uncostedLines ?? 0 })}
                </span>
              )}
            </div>
          </div>
          {isAdmin && (
            <Button type="button" onClick={() => setMoving(true)}>
              <Plus className="h-4 w-4" />
              {t("catalog.special.move")}
            </Button>
          )}
        </div>
      </div>

      <div className="space-y-4 px-5 py-5 sm:px-8 lg:px-10">
        <dl className="flex flex-wrap gap-x-10 gap-y-3">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt className="text-[11px] text-[color:var(--iris-ink-mute)]">{label}</dt>
              <dd className="tnum mt-0.5 text-[14px] text-foreground">{value}</dd>
            </div>
          ))}
        </dl>

        <div className="overflow-x-auto border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("catalog.special.colOrder")}</TableHead>
                <TableHead className="max-sm:hidden">{t("catalog.special.colClient")}</TableHead>
                <TableHead className="max-sm:hidden">{t("catalog.special.colDate")}</TableHead>
                <TableHead className="max-sm:hidden">{t("catalog.special.colStatus")}</TableHead>
                <TableHead className="text-right">{t("catalog.special.colQuantity")}</TableHead>
                <TableHead className="text-right">{t("catalog.special.colPrice")}</TableHead>
                {isAdmin && (
                  <TableHead className="text-right">{t("catalog.special.colCost")}</TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {uses.map((use) => (
                <TableRow key={`${use.workOrderId}:${use.lineId}`}>
                  <TableCell className="whitespace-normal">
                    <Link
                      to={`/work-orders/${use.workOrderId}`}
                      className="tnum underline-offset-2 hover:underline"
                    >
                      {use.orderNumber}
                    </Link>
                    <div className="tnum text-[11px] text-[color:var(--iris-ink-soft)] sm:hidden">
                      {use.clientName}
                      <br />
                      {formatWorkOrderDate(use.issueDate)} · {getWorkOrderStatusLabel(use.status)}
                    </div>
                  </TableCell>
                  <TableCell className="max-sm:hidden">{use.clientName}</TableCell>
                  <TableCell className="tnum max-sm:hidden">{formatWorkOrderDate(use.issueDate)}</TableCell>
                  <TableCell className="max-sm:hidden">{getWorkOrderStatusLabel(use.status)}</TableCell>
                  <TableCell className="tnum text-right">
                    {use.quantity.toLocaleString("sr-RS")} {use.unit}
                  </TableCell>
                  <TableCell className="tnum text-right">{formatCatalogPrice(use.unitPrice)}</TableCell>
                  {isAdmin && (
                    <TableCell className="tnum text-right">
                      {use.unitCost === null ? (
                        <button
                          type="button"
                          onClick={() => void openCost(use.workOrderId)}
                          className="iris-focusable text-[color:var(--iris-accent)] underline-offset-2 hover:underline"
                        >
                          {t("workOrders.costReview.bulk.enterCost")}
                        </button>
                      ) : (
                        formatCatalogPrice(use.unitCost)
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        {uses.some((use) => use.status === "cancelled") && (
          <p className="text-[11px] text-[color:var(--iris-ink-mute)]">
            {t("catalog.special.totalsHint")}
          </p>
        )}
      </div>

      {moving && (
        <MoveToCatalogDialog detail={data} onClose={() => setMoving(false)} onMoved={handleMoved} />
      )}
      {costOrder && (
        <CostEntryDialog order={costOrder} onClose={() => setCostOrder(null)} onSaved={() => undefined} />
      )}
    </>
  );
}

export default SpecialItemPage;
