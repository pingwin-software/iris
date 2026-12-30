import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { CostEntryDialog } from "@/components/WorkOrders/CostEntryDialog";
import { formatCatalogPrice } from "@/lib/catalog";
import { formatActionError } from "@/lib/errors";
import { queryKeys } from "@/lib/query-client";
import { formatWorkOrderDate, getWorkOrderStatusLabel } from "@/shared/utils/work-orders";
import type { WorkOrder } from "@/types/work-order";

/** The orders a catalog item is on, at what quantity and price; admins also enter costs here. */
export function CatalogItemUses({
  itemId,
  isAdmin,
}: {
  itemId: string;
  isAdmin: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { data, error } = useQuery({
    queryKey: queryKeys.catalogItemUsage(itemId),
    queryFn: () => window.api.getCatalogItemUsage(itemId),
    staleTime: 0,
  });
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

  if (!data) {
    return error ? (
      <p role="alert" className="text-[13px] text-[color:var(--iris-ink-soft)]">
        {formatActionError(t("catalog.uses.loadError"), error)}
      </p>
    ) : (
      <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
    );
  }

  const { uses } = data;
  const facts: Array<[string, string]> = [
    [t("catalog.uses.orders"), String(data.orderCount)],
    [t("catalog.uses.lastPrice"), formatCatalogPrice(data.lastUnitPrice)],
    [t("catalog.uses.revenue"), formatCatalogPrice(data.revenue)],
  ];
  if (isAdmin) {
    facts.push(
      [t("catalog.uses.lastCost"), formatCatalogPrice(data.lastUnitCost)],
      [t("catalog.uses.profit"), data.uncostedLines === uses.length ? "—" : formatCatalogPrice(data.profit)],
    );
  }

  return (
    <section>
      <div className="mb-3 border-b border-border pb-2 text-[13px] font-medium">
        {t("catalog.uses.title")}
        {isAdmin && Boolean(data.uncostedLines) && (
          <span className="font-normal text-[color:var(--iris-accent)]">
            {" · "}
            {t("catalog.uses.uncosted", { count: data.uncostedLines ?? 0 })}
          </span>
        )}
      </div>
      {uses.length === 0 ? (
        <p className="text-[12px] text-[color:var(--iris-ink-mute)]">{t("catalog.uses.empty")}</p>
      ) : (
        <div className="space-y-4">
          <dl className="flex flex-wrap gap-x-10 gap-y-3">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt className="text-[11px] text-[color:var(--iris-ink-mute)]">{label}</dt>
                <dd className="tnum mt-0.5 text-[14px] text-foreground">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="max-h-96 overflow-auto border border-border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("catalog.uses.colOrder")}</TableHead>
                  <TableHead className="max-sm:hidden">{t("catalog.uses.colClient")}</TableHead>
                  <TableHead className="max-sm:hidden">{t("catalog.uses.colDate")}</TableHead>
                  <TableHead className="max-sm:hidden">{t("catalog.uses.colStatus")}</TableHead>
                  <TableHead className="text-right">{t("catalog.uses.colQuantity")}</TableHead>
                  <TableHead className="text-right">{t("catalog.uses.colPrice")}</TableHead>
                  {isAdmin && <TableHead className="text-right">{t("catalog.uses.colCost")}</TableHead>}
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
            <p className="text-[11px] text-[color:var(--iris-ink-mute)]">{t("catalog.uses.totalsHint")}</p>
          )}
        </div>
      )}
      {costOrder && (
        <CostEntryDialog order={costOrder} onClose={() => setCostOrder(null)} onSaved={() => undefined} />
      )}
    </section>
  );
}
