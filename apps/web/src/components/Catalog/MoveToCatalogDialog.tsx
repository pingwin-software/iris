import { useEffect, useState } from "react";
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
import { Input } from "@/components/ui/input";
import { formatActionError } from "@/lib/errors";
import { moveSpecialItemToCatalog, type MoveToCatalogResult } from "@/lib/special-items";
import { parseCost } from "@/lib/work-orders/bulk-cost";
import {
  catalogKindFor,
  findCatalogItemByName,
  netCatalogPrice,
} from "@/lib/work-orders/catalog-price-sync";
import { DEFAULT_VAT_TYPE, vatRateForTaxGroup } from "@/shared/utils/vat";
import type { SpecialItemDetail } from "@/types/special-items";

function amountText(value: number | null): string {
  return value === null ? "" : String(value).replace(".", ",");
}

/** "Dodaj u cenovnik": confirms name, unit and prices, then moves the item. */
export function MoveToCatalogDialog({
  detail,
  onClose,
  onMoved,
}: {
  detail: SpecialItemDetail;
  onClose: () => void;
  onMoved: (result: MoveToCatalogResult) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { item, uses } = detail;
  const [name, setName] = useState(item.name);
  const [unit, setUnit] = useState<string>(item.unit);
  // Prices on orders can carry PDV (otkup); the price list keeps net ones.
  const [salePrice, setSalePrice] = useState(() =>
    amountText(
      netCatalogPrice(
        item.lastUnitPrice,
        item.kind,
        uses[0]?.billingDocumentType ?? null,
        vatRateForTaxGroup(DEFAULT_VAT_TYPE),
      ),
    ),
  );
  const [cost, setCost] = useState(() => amountText(item.lastUnitCost));
  const [exists, setExists] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    const wanted = name.trim();
    if (!wanted) return;
    const timer = window.setTimeout(() => {
      findCatalogItemByName(wanted, catalogKindFor(item.kind))
        .then((found) => active && setExists(found !== null))
        // Only a hint: the move itself looks the name up again.
        .catch(() => undefined);
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [name, item.kind]);

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    const sale = parseCost(salePrice);
    const purchase = parseCost(cost);
    if (!name.trim() || !unit.trim() || sale === "invalid" || purchase === "invalid") {
      toast.error(t("catalog.special.invalid"));
      return;
    }
    setSaving(true);
    try {
      onMoved(
        await moveSpecialItemToCatalog(detail, {
          name: name.trim(),
          unit: unit.trim(),
          salePrice: sale,
          purchasePrice: purchase,
          taxGroup: DEFAULT_VAT_TYPE,
        }),
      );
    } catch (error) {
      toast.error(formatActionError(t("catalog.special.moveError"), error));
    } finally {
      setSaving(false);
    }
  };

  const field = (label: string, value: string, onChange: (next: string) => void, amount = false) => (
    <label className="grid gap-1 text-[11px] text-[color:var(--iris-ink-soft)]">
      {label}
      <Input
        value={value}
        inputMode={amount ? "decimal" : undefined}
        disabled={saving}
        onChange={(event) => onChange(event.target.value)}
        className={amount ? "tnum text-[13px]" : "text-[13px]"}
      />
    </label>
  );

  return (
    <AlertDialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <AlertDialogContent className="data-[size=default]:max-w-[calc(100vw-2rem)] data-[size=default]:sm:max-w-md">
        <form onSubmit={(event) => void submit(event)} className="grid gap-4">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("catalog.special.move")}</AlertDialogTitle>
            <AlertDialogDescription>
              {exists
                ? t("catalog.special.moveExisting", { name: name.trim() })
                : t("catalog.special.moveBody")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {field(t("catalog.special.name"), name, setName)}
          {!exists && (
            <div className="grid gap-3 sm:grid-cols-3">
              {field(t("catalog.special.unit"), unit, setUnit)}
              {field(t("catalog.special.salePrice"), salePrice, setSalePrice, true)}
              {field(t("catalog.special.cost"), cost, setCost, true)}
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel type="button" disabled={saving}>
              {t("common.cancel")}
            </AlertDialogCancel>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {t("catalog.special.move")}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
