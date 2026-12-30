import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

export type FormSectionId = "client" | "items" | "job" | "assignment" | "document" | "notes";

interface FormSectionProps {
  id: FormSectionId;
  title: string;
  tourId?: string;
  open: boolean;
  onOpenChange: (id: FormSectionId, open: boolean) => void;
  /** What the section holds, shown in its heading while it is closed. */
  summary: string;
  children: React.ReactNode;
}

/**
 * One section of the work-order form. A closed section only hides its fields:
 * they stay mounted, so their values and validation keep working, and the form
 * opens the section when one of them has an error.
 */
export function FormSection({
  id,
  title,
  tourId,
  open,
  onOpenChange,
  summary,
  children,
}: FormSectionProps): React.JSX.Element {
  const { t } = useTranslation();
  const bodyId = `work-order-section-${id}-body`;
  return (
    <section
      id={`work-order-section-${id}`}
      data-form-section={id}
      data-tour={tourId}
      className="mb-3 scroll-mt-28 border border-[color:var(--iris-border-soft)] bg-card lg:scroll-mt-20"
    >
      <h2 data-tour={tourId ? `${tourId}-heading` : undefined}>
        {/* Not a <button>: the form's fieldset disables those in the read-only
            view, where looking into a section must still work. */}
        <a
          href={`#${bodyId}`}
          role="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={(event) => {
            event.preventDefault();
            onOpenChange(id, !open);
          }}
          onKeyDown={(event) => {
            if (event.key !== " ") return;
            event.preventDefault();
            onOpenChange(id, !open);
          }}
          className="iris-focusable flex min-h-11 items-center gap-3 px-4 py-2.5 sm:px-6"
        >
          <span className="shrink-0 text-[13px] font-medium text-foreground">{title}</span>
          <span className="min-w-0 flex-1 truncate text-[12px] text-[color:var(--iris-ink-soft)]">
            {open ? "" : summary || t("workOrders.form.emptySection")}
          </span>
          <ChevronDown
            aria-hidden
            className={cn(
              "h-4 w-4 shrink-0 text-[color:var(--iris-ink-mute)] transition-transform",
              open && "rotate-180",
            )}
          />
        </a>
      </h2>
      <div
        id={bodyId}
        hidden={!open}
        className="border-t border-[color:var(--iris-border-soft)] px-4 py-5 sm:px-6"
      >
        {children}
      </div>
    </section>
  );
}
