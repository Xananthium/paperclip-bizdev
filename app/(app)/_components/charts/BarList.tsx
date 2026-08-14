/** Horizontal bar list — the workhorse "X by category" visualization.
 * Plain divs (no chart lib), color never the sole encoding (label + value
 * always printed), and the data IS the accessible representation. */
import { formatMetricValue } from "./Stat";
import type { MetricFormat } from "@/insights/types";

export interface BarListRow {
  label: string;
  value: number | null;
  /** Optional secondary text, e.g. "12 of 97". */
  detail?: string;
}

export function BarList({
  rows,
  format,
  emptyText = "No data in this period.",
  maxRows = 12,
}: {
  rows: BarListRow[];
  format?: MetricFormat;
  emptyText?: string;
  maxRows?: number;
}) {
  const visible = rows.filter((r) => r.value !== null).slice(0, maxRows);
  if (!visible.length) {
    return <p className="py-6 text-center text-sm text-muted/70">{emptyText}</p>;
  }
  const max = Math.max(...visible.map((r) => r.value ?? 0), 0.000001);
  return (
    <ul className="flex flex-col gap-2">
      {visible.map((r) => (
        <li key={r.label} className="grid grid-cols-[minmax(90px,30%)_1fr_auto] items-center gap-2 text-sm">
          <span className="truncate text-ink/85" title={r.label}>
            {r.label}
          </span>
          <span className="h-3 overflow-hidden rounded-sm bg-raised" aria-hidden="true">
            <span
              className="block h-full rounded-sm bg-primary/70"
              style={{ width: `${Math.max(2, ((r.value ?? 0) / max) * 100)}%` }}
            />
          </span>
          <span className="tabular-nums text-ink">
            {formatMetricValue(r.value, format)}
            {r.detail && <span className="ml-1 text-xs text-muted/70">{r.detail}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
