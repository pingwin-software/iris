import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import type { CostEntry } from "@/hooks/useCostEntry";
import type { UncostedRow } from "@/lib/work-orders/bulk-cost";

/** The cost box of one uncosted line. */
export function CostField({
  row,
  entry,
  disabled,
}: {
  row: UncostedRow;
  entry: CostEntry;
  disabled: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <Input
      data-cost-field
      inputMode="decimal"
      enterKeyHint="next"
      autoComplete="off"
      aria-label={t("workOrders.costReview.bulk.costFor", {
        item: row.description,
        order: row.orderNumber,
      })}
      aria-invalid={entry.isInvalid(row.key) || undefined}
      value={entry.valueFor(row.key)}
      onChange={(event) => entry.change(row.key, event.target.value)}
      onKeyDown={entry.onKeyDown}
      className="tnum ml-auto h-9 w-28 text-right"
      disabled={disabled}
    />
  );
}
