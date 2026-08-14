/** Metric value formatting — one implementation for UI, CSV notices, and
 * worker notifications. null renders as "—", never 0%. */
import type { MetricFormat } from "./types";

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
