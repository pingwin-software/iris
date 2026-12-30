import { useEffect, useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'
import { setDecorations, useHoliday } from '@/lib/holiday'
import './holiday.css'

/**
 * The holiday decorations (lib/holiday.ts says when). All of it is for the
 * eye only: hidden from a screen reader, deaf to taps and never printed. Under reduced motion the lights hold still and it does
 * not snow.
 */

/** Bulbs strung along the top edge of the app. */
export function HolidayLights(): React.JSX.Element | null {
  const { on } = useHoliday()
  return on ? <div className="iris-holiday-lights print:hidden" aria-hidden="true" /> : null
}

/** A number in 0..1 that is always the same for the same flake, so a re-render never reshuffles the snow. */
function scatter(i: number, salt: number): number {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453
  return x - Math.floor(x)
}

function flakeStyle(i: number, once: boolean): CSSProperties {
  const secs = once ? 5 + scatter(i, 3) * 3 : 9 + scatter(i, 3) * 9
  return {
    left: `${(scatter(i, 1) * 100).toFixed(2)}%`,
    ['--size' as string]: `${(3 + scatter(i, 2) * 5).toFixed(1)}px`,
    ['--drift' as string]: `${(scatter(i, 4) * 80 - 40).toFixed(0)}px`,
    animationDuration: `${secs.toFixed(2)}s`,
    // Endless snow is already falling when the screen opens; a flurry starts from the top.
    animationDelay: `${(once ? scatter(i, 5) * 2.5 : -scatter(i, 5) * secs).toFixed(2)}s`,
  }
}

function Snow({ flakes, once = false }: { flakes: number; once?: boolean }): React.JSX.Element {
  return (
    <div className={once ? 'iris-snow iris-snow-once print:hidden' : 'iris-snow print:hidden'} aria-hidden="true">
      {Array.from({ length: flakes }, (_, i) => (
        <span key={i} className="iris-snow-flake" style={flakeStyle(i, once)} />
      ))}
    </div>
  )
}

/** Quiet snow behind the sign-in card. */
export function Snowfall(): React.JSX.Element | null {
  const { on } = useHoliday()
  return on ? <Snow flakes={40} /> : null
}

/** The slowest flake of a flurry: its delay and its fall. */
const FLURRY_MS = 11_000
let flurried = false

/** One short flurry over the app, once per page load, then it is gone. */
export function Flurry(): React.JSX.Element | null {
  const { on } = useHoliday()
  const [falling, setFalling] = useState(() => !flurried)
  useEffect(() => {
    if (!on || !falling) return
    flurried = true
    const id = setTimeout(() => setFalling(false), FLURRY_MS)
    return () => clearTimeout(id)
  }, [on, falling])
  return on && falling ? <Snow flakes={28} once /> : null
}

/** The off switch: a row of the Theme card in Settings, in season only. */
export function HolidaySetting(): React.JSX.Element | null {
  const { t } = useTranslation()
  const { season, on } = useHoliday()
  if (!season) return null
  return (
    <label className="group flex cursor-pointer items-center justify-between gap-3 border-t border-border px-5 py-3.5 transition-colors hover:bg-black/[0.02]">
      <span className="min-w-0">
        <span className="block text-[13px] font-medium text-foreground">{t('settings.theme.holiday')}</span>
        <span className="block text-[11px] text-[color:var(--iris-ink-soft)]">{t('settings.theme.holidayHint')}</span>
      </span>
      <Checkbox
        checked={on}
        onCheckedChange={(checked) => setDecorations(checked === true)}
        aria-label={t('settings.theme.holiday')}
      />
    </label>
  )
}
