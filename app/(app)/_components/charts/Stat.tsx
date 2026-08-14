/** KPI stat tile. Renders `—` for null (a rate with no denominator is not
 * 0%), shows numerator/denominator context and an optional comparison
 * delta with directionality-aware coloring. Pure server component. */
import type { MeasureValue, MetricFormat, Directionality } from "@/insights/types";

export function formatMetricValue(value: number | null, format?: MetricFormat): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  switch (format) {
    case "percent":
      return `${(value * 100).toFixed(1)}%`;
    case "currency_cents":
      return `$${(value / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
    case "days":
      return `${value.toFixed(1)}d`;
    default:
      return value.toLocaleString("en-US", { maximumFractionDigits: 1 });
  }
}

export function Stat({
  label,
  measure,
  format,
  directionality = "neutral",
  hint,
  passive,
}: {
  label: string;
  measure: MeasureValue | undefined;
  format?: MetricFormat;
  directionality?: Directionality;
  /** Small context line, e.g. "12 of 97 people" or the period. */
  hint?: string;
  /** Passive diagnostics get a visible caveat chip. */
  passive?: boolean;
}) {
  const value = measure?.value ?? null;
  const prior = measure?.comparisonValue ?? null;
  let delta: { text: string; good: boolean | null } | null = null;
  if (value !== null && prior !== null && prior !== 0) {
    const change = (value - prior) / Math.abs(prior);
    const rising = change >= 0;
    const good =
      directionality === "neutral" ? null : directionality === "up_is_good" ? rising : !rising;
    delta = { text: `${rising ? "+" : ""}${(change * 100).toFixed(0)}%`, good };
  }
  return (
    <div className="rounded-xl border border-edge bg-surface p-4">
      <div className="flex items-center gap-2 text-xs text-muted">
        {label}
        {passive && (
          <span className="rounded bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning">
            passive
          </span>
        )}
      </div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="text-2xl font-semibold">{formatMetricValue(value, format)}</span>
        {delta && (
          <span
            className={
              delta.good === null
                ? "text-xs text-muted"
                : delta.good
                  ? "text-xs text-teal"
                  : "text-xs text-danger"
            }
          >
            {delta.text}
          </span>
        )}
      </div>
      {measure?.numerator !== undefined && measure?.denominator !== undefined ? (
        <div className="mt-1 text-xs text-muted/70">
          {measure.numerator.toLocaleString()} of {measure.denominator.toLocaleString()}
          {hint ? ` · ${hint}` : ""}
        </div>
      ) : hint ? (
        <div className="mt-1 text-xs text-muted/70">{hint}</div>
      ) : null}
    </div>
  );
}
