import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Coins, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  buildCostUpdates,
  collectUncostedRows,
  lineNameKey,
  loadCostReviewOrders,
  parseCost,
  saveCostUpdates,
} from "@/lib/work-orders/bulk-cost";
import { CostField } from "@/components/WorkOrders/CostField";
import { UnsavedChangesDialog } from "@/components/UnsavedChangesDialog";
import { useCostEntry } from "@/hooks/useCostEntry";
import { useUnsavedChangesGuard } from "@/hooks/useUnsavedChangesGuard";
import { formatActionError } from "@/lib/errors";
import { specialItemPath } from "@/lib/special-items";
import type { WorkOrder } from "@/types/work-order";

function formatMoney(value: number): string {
  return value.toLocaleString("sr-RS", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * Admin cost entry: every line still missing a cost, across all orders, in one
 * table with the cursor in the first empty field. Costs can be typed per line,
 * copied to every line of the same name, or filled as a percentage of the
 * price, then saved order by order in one go.
 */
function CostReviewPage(): React.JSX.Element {
  const { t } = useTranslation();
  const [orders, setOrders] = useState<WorkOrder[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sameName, setSameName] = useState(true);
  const [percent, setPercent] = useState("");
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState<{ done: number; total: number } | null>(null);
  const rows = useMemo(() => collectUncostedRows(orders ?? []), [orders]);
  const entry = useCostEntry(rows, sameName);
  const { reset, costs } = entry;
  const guard = useUnsavedChangesGuard(entry.dirty);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const next = await loadCostReviewOrders();
      setOrders(next);
      // Costs typed for orders that failed to save stay; saved ones go.
      reset(collectUncostedRows(next));
    } catch (error) {
      setLoadError(formatActionError(t("workOrders.costReview.bulk.loadError"), error));
    }
  }, [reset, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // The admin came here to type: put the cursor in the first field, once.
  const focused = useRef(false);
  const { focusFirst } = entry;
  useEffect(() => {
    if (focused.current || rows.length === 0) return;
    focused.current = true;
    focusFirst();
  }, [focusFirst, rows.length]);

  const visibleRows = useMemo(() => {
    const query = lineNameKey(search);
    if (!query) return rows;
    return rows.filter(
      (row) =>
        lineNameKey(row.description).includes(query) ||
        lineNameKey(row.orderNumber).includes(query) ||
        lineNameKey(row.clientName).includes(query),
    );
  }, [rows, search]);
  const updates = useMemo(() => buildCostUpdates(orders ?? [], costs), [orders, costs]);

  const fillByPercent = (): void => {
    const value = parseCost(percent);
    if (value === null || value === "invalid") {
      toast.error(t("workOrders.costReview.bulk.percentInvalid"));
      return;
    }
    entry.fillPercent(visibleRows, value);
  };

  const save = async (): Promise<void> => {
    if (rows.some((row) => entry.isInvalid(row.key))) {
      // The bad field may be hidden by the search.
      if (!entry.focusInvalid()) setSearch("");
      toast.error(t("workOrders.costReview.bulk.invalid"));
      return;
    }
    if (updates.length === 0) return;
    setSaving({ done: 0, total: updates.length });
    const { saved, failed } = await saveCostUpdates(updates, (done) =>
      setSaving({ done, total: updates.length }),
    );
    setSaving(null);
    if (saved > 0) toast.success(t("workOrders.costReview.bulk.saved", { count: saved }));
    if (failed.length > 0) {
      toast.error(t("workOrders.costReview.bulk.failed", { orders: failed.join(", ") }));
    }
    await load();
  };

  return (
    <div ref={entry.containerRef}>
      <div className="animate-iris-enter border-b border-border px-5 pt-5 pb-4 sm:px-8 lg:px-10">
        <h1 className="flex items-center gap-2.5 text-[24px] font-normal tracking-[-0.5px] text-foreground">
          <Coins className="h-6 w-6 text-[color:var(--iris-accent)]" strokeWidth={1.5} />
          {t("workOrders.costReview.title")}
        </h1>
        <div className="text-[12px] text-[color:var(--iris-ink-soft)]">
          {t("workOrders.costReview.subtitle")}
        </div>
      </div>

      <div className="px-5 pb-10 sm:px-8 lg:px-10">
        {orders === null && !loadError && (
          <div className="flex items-center justify-center py-20 text-muted-foreground">
            <Loader2 className="mr-2 h-5 w-5 animate-spin" />
            <span className="text-sm">{t("workOrders.list.loading")}</span>
          </div>
        )}
        {loadError && (
          <div role="alert" className="text-sm text-destructive">
            {loadError}
          </div>
        )}
        {orders !== null && rows.length === 0 && (
          <div className="py-12 text-center text-sm text-muted-foreground">
            {t("workOrders.costReview.empty")}
          </div>
        )}

        {rows.length > 0 && (
          <>
            <div className="sticky top-0 z-20 -mx-5 mb-2 flex items-center justify-between gap-2 border-b border-border bg-background px-5 py-3 text-[12px] sm:-mx-8 sm:px-8 lg:-mx-10 lg:px-10">
                <span className="text-[color:var(--iris-ink-mute)]">
                  {t("workOrders.costReview.bulk.summary", {
                    filled: costs.size,
                    total: rows.length,
                  })}
                </span>
                <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!entry.dirty || saving !== null}
                  onClick={() => reset()}
                >
                  {t("workOrders.costReview.bulk.clear")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  data-cost-save
                  disabled={!entry.dirty || saving !== null}
                  onClick={() => void save()}
                >
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {saving
                    ? t("workOrders.costReview.bulk.saving", saving)
                    : updates.length === 0
                      ? t("workOrders.costReview.bulk.dialogSave")
                      : t("workOrders.costReview.bulk.save", { count: updates.length })}
                </Button>
                </div>
            </div>
            <div className="flex flex-wrap items-end gap-x-4 gap-y-3 py-3 text-[12px]">
              <label className="flex flex-col gap-1">
                <span className="text-[10px] uppercase tracking-[0.6px] text-[color:var(--iris-ink-mute)]">
                  {t("workOrders.costReview.bulk.search")}
                </span>
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  className="h-8 w-56"
                />
              </label>
              <label className="flex items-center gap-2 pb-2">
                <Checkbox
                  checked={sameName}
                  onCheckedChange={(checked) => setSameName(checked === true)}
                />
                {t("workOrders.costReview.bulk.sameName")}
              </label>
              <div className="flex items-end gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] uppercase tracking-[0.6px] text-[color:var(--iris-ink-mute)]">
                    {t("workOrders.costReview.bulk.percent")}
                  </span>
                  <Input
                    inputMode="decimal"
                    value={percent}
                    onChange={(event) => setPercent(event.target.value)}
                    className="h-8 w-20"
                    placeholder="60"
                  />
                </label>
                <Button type="button" variant="outline" size="sm" onClick={fillByPercent}>
                  {t("workOrders.costReview.bulk.fillEmpty")}
                </Button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="max-sm:hidden">{t("workOrders.costReview.bulk.colOrder")}</TableHead>
                    <TableHead className="max-sm:hidden">{t("workOrders.costReview.bulk.colClient")}</TableHead>
                    <TableHead>{t("workOrders.costReview.bulk.colItem")}</TableHead>
                    <TableHead className="text-right max-sm:hidden">{t("workOrders.form.colQuantity")}</TableHead>
                    <TableHead className="text-right max-sm:hidden">{t("workOrders.form.colPrice")}</TableHead>
                    <TableHead className="text-right">{t("workOrders.form.colCost")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleRows.map((row) => {
                    const itemPath = row.catalogItemId
                      ? `/catalog/${row.catalogItemId}`
                      : specialItemPath(row.kind, row.description);
                    return (
                      <TableRow key={row.key}>
                        <TableCell className="max-sm:hidden">
                          <Link
                            to={`/work-orders/${row.orderId}`}
                            className="underline-offset-2 hover:underline"
                          >
                            {row.orderNumber}
                          </Link>
                        </TableCell>
                        <TableCell className="text-[color:var(--iris-ink-soft)] max-sm:hidden">
                          {row.clientName}
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          {itemPath ? (
                            <Link
                              to={itemPath}
                              className="underline-offset-2 hover:underline"
                            >
                              {row.description}
                            </Link>
                          ) : (
                            row.description
                          )}
                          <div className="text-[10px] uppercase tracking-[0.6px] text-[color:var(--iris-ink-mute)]">
                            {t(`workOrders.lineKind.${row.kind}`)}
                          </div>
                          {/* On phones the other columns fold in here, so the
                              cost field is never off the screen. */}
                          <div className="tnum mt-0.5 text-[11px] text-[color:var(--iris-ink-soft)] sm:hidden">
                            {row.orderNumber} · {row.clientName}
                            <br />
                            {row.quantity.toLocaleString("sr-RS")} {row.unit} × {formatMoney(row.unitPrice)}
                          </div>
                        </TableCell>
                        <TableCell className="tnum text-right max-sm:hidden">
                          {row.quantity.toLocaleString("sr-RS")} {row.unit}
                        </TableCell>
                        <TableCell className="tnum text-right max-sm:hidden">{formatMoney(row.unitPrice)}</TableCell>
                        <TableCell className="text-right">
                          <CostField row={row} entry={entry} disabled={saving !== null} />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </div>
      <UnsavedChangesDialog {...guard} />
    </div>
  );
}

export default CostReviewPage;
