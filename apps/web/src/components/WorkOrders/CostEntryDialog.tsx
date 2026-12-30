import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { CostField } from "@/components/WorkOrders/CostField";
import { useCostEntry } from "@/hooks/useCostEntry";
import { formatActionError } from "@/lib/errors";
import { buildCostUpdates, collectUncostedRows } from "@/lib/work-orders/bulk-cost";
import { formatWorkOrderPrice } from "@/shared/utils/work-orders";
import type { WorkOrder } from "@/types/work-order";

interface CostEntryDialogProps {
  order: WorkOrder;
  onClose: () => void;
  onSaved: (order: WorkOrder) => void;
}

/** Quick cost entry for one order: only its lines that still miss a cost. */
export function CostEntryDialog({ order, onClose, onSaved }: CostEntryDialogProps): React.JSX.Element {
  const { t } = useTranslation();
  const rows = useMemo(() => collectUncostedRows([order]), [order]);
  const entry = useCostEntry(rows, false);
  const [saving, setSaving] = useState(false);

  const save = async (): Promise<void> => {
    if (entry.focusInvalid()) {
      toast.error(t("workOrders.costReview.bulk.invalid"));
      return;
    }
    const [update] = buildCostUpdates([order], entry.costs);
    if (!update) return;
    setSaving(true);
    try {
      const updated = await window.api.updateWorkOrder(order.id, {
        invoiceDraft: { ...order.invoiceDraft, lineItems: update.lineItems },
      });
      if (!updated) throw new Error(t("workOrders.toast.notFound"));
      toast.success(t("workOrders.costReview.bulk.dialogSaved"));
      onSaved(updated);
      onClose();
    } catch (error) {
      toast.error(formatActionError(t("workOrders.costReview.bulk.dialogError"), error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AlertDialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <AlertDialogContent
        className="data-[size=default]:max-w-[calc(100vw-2rem)] data-[size=default]:sm:max-w-lg"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          entry.focusFirst();
        }}
      >
        <div ref={entry.containerRef} className="grid gap-4">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("workOrders.costReview.bulk.dialogTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("workOrders.costReview.bulk.dialogBody", {
                order: order.orderNumber,
                client: order.clientName,
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="max-h-[50dvh] divide-y divide-[color:var(--iris-border-soft)] overflow-y-auto border-y border-[color:var(--iris-border-soft)]">
            {rows.map((row) => (
              <li key={row.key} className="flex items-center justify-between gap-4 py-2.5 pr-1">
                <div className="min-w-0">
                  <div className="text-[13px] text-foreground">{row.description}</div>
                  <div className="tnum text-[11px] text-[color:var(--iris-ink-soft)]">
                    {row.quantity.toLocaleString("sr-RS")} {row.unit} ×{" "}
                    {formatWorkOrderPrice(row.unitPrice)}
                  </div>
                </div>
                <div className="shrink-0">
                  <CostField row={row} entry={entry} disabled={saving} />
                </div>
              </li>
            ))}
          </ul>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>{t("common.cancel")}</AlertDialogCancel>
            <Button
              type="button"
              data-cost-save
              disabled={!entry.dirty || saving}
              onClick={() => void save()}
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {t("workOrders.costReview.bulk.dialogSave")}
            </Button>
          </AlertDialogFooter>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
