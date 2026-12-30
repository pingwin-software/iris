import { useCallback, useRef, useState } from "react";
import { fillEmptyByPercent, parseCost, setRowCost, type UncostedRow } from "@/lib/work-orders/bulk-cost";

export interface CostEntry {
  /** Valid costs by row key. */
  costs: ReadonlyMap<string, number>;
  /** True once anything is typed or filled in. */
  dirty: boolean;
  valueFor: (key: string) => string;
  isInvalid: (key: string) => boolean;
  change: (key: string, raw: string) => void;
  fillPercent: (rows: UncostedRow[], percent: number) => void;
  /** Drops everything, or everything but the given rows. */
  reset: (keep?: UncostedRow[]) => void;
  /** Put on the element around the cost fields; the methods below look in it. */
  containerRef: React.RefObject<HTMLDivElement | null>;
  focusFirst: () => void;
  /** Focuses the first field that is not a valid amount; false when all are fine. */
  focusInvalid: () => boolean;
  /** Enter in a cost field: on to the next empty one, then to the save button. */
  onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void;
}

/**
 * Typed costs for a set of uncosted lines, shared by the cost-review table and
 * the one-order dialog. Text that is not an amount never counts as a cost.
 */
export function useCostEntry(rows: UncostedRow[], sameName: boolean): CostEntry {
  const [costs, setCosts] = useState<Map<string, number>>(() => new Map());
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  // What was typed per row (so "1," stays as typed); rows without a draft show
  // the cost filled in for them.
  const [drafts, setDrafts] = useState<Map<string, string>>(() => new Map());
  const containerRef = useRef<HTMLDivElement | null>(null);

  const isInvalid = (key: string): boolean => parseCost(drafts.get(key) ?? "") === "invalid";

  const change = (key: string, raw: string): void => {
    const next = new Map(drafts);
    if (raw.trim() === "") next.delete(key);
    else next.set(key, raw);
    setDrafts(next);
    const value = parseCost(raw);
    const result = setRowCost({
      rows,
      costs,
      touched,
      key,
      cost: value === "invalid" ? null : value,
      sameName,
    });
    if (value === "invalid") result.touched.add(key);
    setCosts(result.costs);
    setTouched(result.touched);
  };

  const reset = useCallback((keep: UncostedRow[] = []) => {
    const keys = new Set(keep.map((row) => row.key));
    setCosts((prev) => new Map([...prev].filter(([key]) => keys.has(key))));
    setDrafts((prev) => new Map([...prev].filter(([key]) => keys.has(key))));
    setTouched((prev) => new Set([...prev].filter((key) => keys.has(key))));
  }, []);

  const fields = (): HTMLInputElement[] =>
    Array.from(containerRef.current?.querySelectorAll<HTMLInputElement>("input[data-cost-field]") ?? []);

  return {
    costs,
    dirty: costs.size > 0 || drafts.size > 0,
    valueFor: (key) => drafts.get(key) ?? costs.get(key)?.toString().replace(".", ",") ?? "",
    isInvalid,
    change,
    fillPercent: (target, percent) =>
      setCosts(fillEmptyByPercent(target.filter((row) => !drafts.has(row.key)), costs, percent)),
    reset,
    containerRef,
    focusFirst: () => fields()[0]?.focus(),
    focusInvalid: () => {
      const field = fields().find((input) => input.getAttribute("aria-invalid") === "true");
      field?.focus();
      return field !== undefined;
    },
    onKeyDown: (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      const all = fields();
      const at = all.indexOf(event.currentTarget);
      const next = [...all.slice(at + 1), ...all.slice(0, at)].find((input) => input.value === "");
      if (next) next.focus();
      else containerRef.current?.querySelector<HTMLButtonElement>("button[data-cost-save]")?.focus();
    },
  };
}
