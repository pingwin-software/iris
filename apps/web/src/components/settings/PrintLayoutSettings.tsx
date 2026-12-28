import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { LayoutTemplate, Pencil } from 'lucide-react'
import { useOrganization } from '@/hooks/useOrganization'

/**
 * Admin-only Settings card leading to the print layout editor (D-031). It
 * replaces the old on/off list of PDF sections: a block that is not on the
 * sheet is a section that does not print.
 */
export function PrintLayoutSettings(): React.JSX.Element {
  const { t } = useTranslation()
  const { printLayout } = useOrganization()
  return (
    <section className="max-w-2xl border border-border bg-card">
      <div className="flex items-center gap-2.5 border-b border-border px-5 py-4">
        <LayoutTemplate size={16} className="text-[color:var(--iris-accent)]" />
        <div>
          <div className="text-[13px] font-medium text-foreground">
            {t('settings.printLayout.card.title')}
          </div>
          <div className="text-[11px] text-[color:var(--iris-ink-soft)]">
            {t('settings.printLayout.card.hint')}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="text-[12px] text-[color:var(--iris-ink-soft)]">
          {printLayout
            ? t('settings.printLayout.card.stateCustom')
            : t('settings.printLayout.card.stateBuiltIn')}
        </div>
        <Link
          to="/settings/print-layout"
          className="iris-focusable iris-press inline-flex items-center justify-center gap-2 bg-foreground px-4 py-2 text-[12px] font-medium text-background hover:bg-foreground/90"
        >
          <Pencil className="h-3.5 w-3.5" />
          {t('settings.printLayout.card.open')}
        </Link>
      </div>
    </section>
  )
}
