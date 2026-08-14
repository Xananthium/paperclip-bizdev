/** Envelope → CSV, pure. RFC 4180 quoting plus the OWASP spreadsheet
 * formula-injection guard: cells beginning with = + - @ (or tab/CR) are
 * prefixed with a single quote so Excel/Sheets render them as text instead
 * of executing them. */
import type { MetricFormat, RunEnvelope } from "./types";

function guardFormula(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

function csvCell(value: string): string {
  const guarded = guardFormula(value);
  return /[",\n\r]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

function formatValue(value: number | null, format?: MetricFormat): string {
  if (value === null) return "";
  switch (format) {
    case "percent":
      return (value * 100).toFixed(2) + "%";
    case "currency_cents":
      return (value / 100).toFixed(2);
    default:
      return String(value);
  }
}

export function envelopeToCsv(envelope: RunEnvelope): string {
  const header = envelope.columns.map((c) => csvCell(c.label));
  const lines = [header.join(",")];
  for (const row of envelope.rows) {
    const cells: string[] = [];
    for (const col of envelope.columns) {
      if (col.kind === "dimension") {
        cells.push(csvCell(row.dims[col.key] ?? ""));
      } else {
        cells.push(csvCell(formatValue(row.measures[col.key]?.value ?? null, col.format)));
      }
    }
    lines.push(cells.join(","));
  }
  return lines.join("\r\n") + "\r\n";
}
