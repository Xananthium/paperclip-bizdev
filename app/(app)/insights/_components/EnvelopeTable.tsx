/** Tabular rendering of a run envelope — the universal result view (and
 * the accessible representation behind every chart). Pure; usable from
 * server and client components. */
import { formatMetricValue } from "../../_components/charts/Stat";
import type { RunEnvelope } from "@/insights/types";

export function EnvelopeTable({ envelope }: { envelope: RunEnvelope }) {
  if (!envelope.rows.length) {
    return <p className="py-6 text-center text-sm text-muted/70">No rows for this period/filters.</p>;
  }
  return (
    <div className="overflow-x-auto rounded-lg border border-edge">
      <table className="w-full min-w-[480px] text-sm">
        <thead className="bg-raised/40 text-left text-muted">
          <tr>
            {envelope.columns.map((c) => (
              <th key={c.key} className="px-3 py-2">
                {c.label}
              </th>
            ))}
            {envelope.comparison_range && <th className="px-3 py-2">vs prior</th>}
          </tr>
        </thead>
        <tbody>
          {envelope.rows.map((row, i) => (
            <tr key={i} className="border-t border-edge/50">
              {envelope.columns.map((c) => {
                if (c.kind === "dimension") {
                  return (
                    <td key={c.key} className="px-3 py-1.5">
                      {row.dims[c.key] ?? <span className="text-muted/60">(none)</span>}
                    </td>
                  );
                }
                const m = row.measures[c.key];
                return (
                  <td key={c.key} className="px-3 py-1.5 tabular-nums">
                    {formatMetricValue(m?.value ?? null, c.format)}
                    {m?.numerator !== undefined && m?.denominator !== undefined && (
                      <span className="ml-1 text-xs text-muted/60">
                        ({m.numerator}/{m.denominator})
                      </span>
                    )}
                  </td>
                );
              })}
              {envelope.comparison_range && (
                <td className="px-3 py-1.5 text-xs tabular-nums text-muted">
                  {envelope.columns
                    .filter((c) => c.kind === "measure")
                    .map((c) => formatMetricValue(row.comparison?.[c.key]?.value ?? null, c.format))
                    .join(" · ")}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function EnvelopeWarnings({ envelope }: { envelope: RunEnvelope }) {
  if (!envelope.warnings.length) return null;
  return (
    <ul className="mt-2 flex flex-col gap-1">
      {[...new Set(envelope.warnings.map((w) => w.message))].map((message) => (
        <li key={message} className="rounded-md border border-warning/40 bg-warning/10 px-3 py-1.5 text-xs text-warning">
          {message}
        </li>
      ))}
    </ul>
  );
}
