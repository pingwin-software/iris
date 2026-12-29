import { SantaHat } from "@/components/holiday/SantaHat";
import { useHoliday } from "@/lib/holiday";
import { cn } from "@/lib/utils";

interface IrisMarkProps {
  className?: string;
  /** Wears a Santa hat over the holidays (`lib/holiday.ts`): the app and its sign-in, not public pages. */
  festive?: boolean;
  "aria-hidden"?: boolean;
}

/**
 * The Iris brand mark — an iris flower: an ink stem and two leaves with a single
 * ember petal. Ink strokes inherit `currentColor` (set the wrapper's text color),
 * while the petal always uses the ember accent, so the mark adapts to light/dark
 * themes. Source: design system `assets/brand/iris-mark.svg`.
 */
export function IrisMark({ className, festive = false, "aria-hidden": ariaHidden }: IrisMarkProps): React.JSX.Element {
  const { on } = useHoliday();
  const hat = festive && on;
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn(className, hat && "overflow-visible")}
      aria-hidden={ariaHidden || undefined}
      role={ariaHidden ? undefined : "img"}
      aria-label={ariaHidden ? undefined : "Iris"}
    >
      <path d="M24 30 V44" stroke="currentColor" strokeWidth="2.2" />
      <path
        d="M24 29 C19 23 19 13 24 7 C29 13 29 23 24 29 Z"
        stroke="var(--iris-accent)"
        strokeWidth="2.2"
      />
      <path d="M24 29 C18 26 13 27 10 33" stroke="currentColor" strokeWidth="2.2" />
      <path d="M24 29 C30 26 35 27 38 33" stroke="currentColor" strokeWidth="2.2" />
      {hat && <SantaHat transform="translate(24 9) rotate(10) scale(0.56)" />}
    </svg>
  );
}
