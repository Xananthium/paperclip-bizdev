/** Multi-series SVG line chart with an accessible data table (in a
 * <details> below the chart — the table is the equivalent representation,
 * per WCAG, not a decoration). Series are distinguished by color AND by
 * marker shape so color is never the sole encoding. */
import { formatMetricValue } from "./Stat";
import type { MetricFormat } from "@/insights/types";

export interface LineSeries {
  label: string;
  values: (number | null)[];
  format?: MetricFormat;
}

const SERIES_STYLE = [
  { stroke: "var(--primary, #6366f1)", marker: "circle" as const },
  { stroke: "var(--teal, #14b8a6)", marker: "square" as const },
  { stroke: "var(--warning, #d97706)", marker: "triangle" as const },
];

const W = 640;
const H = 180;
const PAD = { top: 10, right: 12, bottom: 22, left: 44 };

export function LineChart({
  labels,
  series,
  title,
  emptyText = "No data in this period.",
}: {
  labels: string[];
  series: LineSeries[];
  title: string;
  emptyText?: string;
}) {
  const points = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  if (!labels.length || !points.length) {
    return <p className="py-6 text-center text-sm text-muted/70">{emptyText}</p>;
  }
  const max = Math.max(...points, 0.000001);
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (labels.length === 1 ? innerW / 2 : (i / (labels.length - 1)) * innerW);
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;

  const gridLines = [0.25, 0.5, 0.75, 1].map((f) => ({
    y: y(max * f),
    label: formatMetricValue(max * f, series[0]?.format),
  }));
  const tickEvery = Math.max(1, Math.ceil(labels.length / 8));

  return (
    <figure>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={title}
        className="w-full"
        preserveAspectRatio="xMidYMid meet"
      >
        {gridLines.map((g) => (
          <g key={g.y}>
            <line x1={PAD.left} x2={W - PAD.right} y1={g.y} y2={g.y} stroke="currentColor" opacity={0.08} />
            <text x={PAD.left - 6} y={g.y + 3} textAnchor="end" fontSize={9} fill="currentColor" opacity={0.5}>
              {g.label}
            </text>
          </g>
        ))}
        {labels.map((l, i) =>
          i % tickEvery === 0 ? (
            <text
              key={l + i}
              x={x(i)}
              y={H - 6}
              textAnchor="middle"
              fontSize={9}
              fill="currentColor"
              opacity={0.5}
            >
              {l.slice(5)}
            </text>
          ) : null,
        )}
        {series.map((s, si) => {
          const style = SERIES_STYLE[si % SERIES_STYLE.length];
          const path = s.values
            .map((v, i) => (v === null ? null : `${x(i)},${y(v)}`))
            .filter(Boolean)
            .join(" ");
          return (
            <g key={s.label}>
              <polyline points={path} fill="none" stroke={style.stroke} strokeWidth={1.8} />
              {s.values.map((v, i) => {
                if (v === null) return null;
                const cx = x(i);
                const cy = y(v);
                if (style.marker === "square") {
                  return <rect key={i} x={cx - 2.2} y={cy - 2.2} width={4.4} height={4.4} fill={style.stroke} />;
                }
                if (style.marker === "triangle") {
                  return (
                    <polygon key={i} points={`${cx},${cy - 3} ${cx - 2.8},${cy + 2.2} ${cx + 2.8},${cy + 2.2}`} fill={style.stroke} />
                  );
                }
                return <circle key={i} cx={cx} cy={cy} r={2.4} fill={style.stroke} />;
              })}
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-1 flex flex-wrap gap-3 text-xs text-muted">
        {series.map((s, si) => {
          const style = SERIES_STYLE[si % SERIES_STYLE.length];
          return (
            <span key={s.label} className="flex items-center gap-1">
              <span
                aria-hidden="true"
                className="inline-block h-2 w-2"
                style={{
                  background: style.stroke,
                  borderRadius: style.marker === "circle" ? "50%" : 0,
                  clipPath:
                    style.marker === "triangle" ? "polygon(50% 0, 0 100%, 100% 100%)" : undefined,
                }}
              />
              {s.label}
            </span>
          );
        })}
      </figcaption>
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer text-muted underline">Data table</summary>
        <div className="overflow-x-auto">
          <table className="mt-2 w-full min-w-[400px] text-left">
            <thead className="text-muted">
              <tr>
                <th className="py-1 pr-3">Period</th>
                {series.map((s) => (
                  <th key={s.label} className="py-1 pr-3">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {labels.map((l, i) => (
                <tr key={l + i} className="border-t border-edge/40">
                  <td className="py-1 pr-3">{l}</td>
                  {series.map((s) => (
                    <td key={s.label} className="py-1 pr-3 tabular-nums">
                      {formatMetricValue(s.values[i] ?? null, s.format)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
