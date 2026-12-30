import { Eye, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { FormSectionId } from "@/components/WorkOrders/FormSection";
import { formatWorkOrderPrice } from "@/shared/utils/work-orders";

const LINKS: Array<{ id: FormSectionId; label: string }> = [
  { id: "client", label: "workOrders.form.navClient" },
  { id: "items", label: "workOrders.form.navItems" },
  { id: "job", label: "workOrders.form.navJob" },
  { id: "document", label: "workOrders.form.navDocument" },
  { id: "notes", label: "workOrders.form.navNotes" },
];

/**
 * The bar that stays on top while a work order is created or edited: what is
 * being edited, its total, links to the sections, cancel and save.
 */
export function WorkOrderFormBar({
  orderNumber,
  clientName,
  total,
  submitting,
  readOnly,
  onJump,
  onCancel,
  onShowPreview,
}: {
  orderNumber: string | null;
  clientName: string;
  total: number;
  submitting: boolean;
  readOnly: boolean;
  onJump: (id: FormSectionId) => void;
  onCancel: () => void;
  /** Set while the print preview is hidden. */
  onShowPreview?: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <div
      role="region"
      aria-label={t("workOrders.form.barAria")}
      className="sticky top-0 z-30 col-span-full -mx-4 mb-4 flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-border bg-background px-4 py-2 sm:mr-0 sm:-ml-10 sm:pr-6 sm:pl-10"
    >
      <div className="min-w-0 flex-1 text-[13px] lg:max-w-[340px] lg:flex-none">
        <div className="truncate text-foreground">
          {[orderNumber, clientName].filter(Boolean).join(" · ") || t("workOrders.create.title")}
        </div>
        <div className="tnum text-[12px] text-[color:var(--iris-ink-soft)]">
          {formatWorkOrderPrice(total)}
        </div>
      </div>
      <nav
        aria-label={t("workOrders.form.sectionsAria")}
        className="flex gap-5 max-lg:order-last max-lg:basis-full max-lg:justify-between max-lg:gap-2 lg:flex-1"
      >
        {LINKS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            onClick={() => onJump(id)}
            className="iris-focusable bg-transparent py-2 text-[12px] text-[color:var(--iris-ink-soft)] hover:text-foreground"
          >
            {t(label)}
          </button>
        ))}
      </nav>
      {onShowPreview && (
        <button
          type="button"
          onClick={onShowPreview}
          className="iris-focusable iris-press hidden items-center gap-1.5 bg-transparent p-0 text-[12px] text-[color:var(--iris-ink-soft)] hover:text-foreground xl:flex"
        >
          <Eye className="h-3.5 w-3.5" />
          {t("workOrders.form.previewShow")}
        </button>
      )}
      <div data-tour="work-order-actions" className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={submitting || readOnly}
          className="iris-focusable iris-press min-h-10 bg-transparent px-2 text-[12px] text-[color:var(--iris-ink-soft)] hover:text-foreground disabled:opacity-60"
        >
          {t("workOrders.form.cancel")}
        </button>
        <button
          type="submit"
          disabled={submitting || readOnly}
          aria-label={t("workOrders.form.submit")}
          className="iris-focusable iris-press flex min-h-10 items-center justify-center gap-2 bg-foreground px-4 text-[12px] font-medium tracking-[0.3px] text-background hover:bg-foreground/90 disabled:opacity-60"
        >
          {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {t("workOrders.form.submitShort")}
        </button>
      </div>
    </div>
  );
}
