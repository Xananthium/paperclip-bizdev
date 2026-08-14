/** Donut for small-cardinality composition. Labels + counts always printed
 * beside it (color never the sole encoding); beyond 6 slices callers
 * should use a BarList instead — this component folds the tail into
 * "Other" defensively. */
const COLORS = [
  "var(--primary, #6366f1)",
  "var(--teal, #14b8a6)",
  "var(--warning, #d97706)",
  "#8b5cf6",
  "#ec4899",
  "#64748b",
];

export interface DonutSlice {
  label: string;
  count: number;
}

export function Donut({ slices, emptyText = "Nothing to break down yet." }: { slices: DonutSlice[]; emptyText?: string }) {
  const nonZero = slices.filter((s) => s.count > 0);
  if (!nonZero.length) {
    return <p className="py-6 text-center text-sm text-muted/70">{emptyText}</p>;
  }
  const head = nonZero.slice(0, 5);
  const tail = nonZero.slice(5);
  const shown = tail.length
    ? [...head, { label: "Other", count: tail.reduce((n, s) => n + s.count, 0) }]
    : head;
  const total = shown.reduce((n, s) => n + s.count, 0);

  const R = 40;
  const C = 2 * Math.PI * R;
  let offset = 0;
  return (
    <div className="flex items-center gap-4">
      <svg viewBox="0 0 100 100" className="h-28 w-28 shrink-0" role="img" aria-label="Composition donut chart">
        {shown.map((s, i) => {
          const frac = s.count / total;
          const dash = `${frac * C} ${C - frac * C}`;
          const el = (
            <circle
              key={s.label}
              cx={50}
              cy={50}
              r={R}
              fill="none"
              stroke={COLORS[i % COLORS.length]}
              strokeWidth={14}
              strokeDasharray={dash}
              strokeDashoffset={-offset * C}
              transform="rotate(-90 50 50)"
            />
          );
          offset += frac;
          return el;
        })}
      </svg>
      <ul className="flex flex-col gap-1 text-sm">
        {shown.map((s, i) => (
          <li key={s.label} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-sm"
              style={{ background: COLORS[i % COLORS.length] }}
            />
            <span className="text-ink/85">{s.label}</span>
            <span className="tabular-nums text-muted">
              {s.count.toLocaleString()} ({((s.count / total) * 100).toFixed(0)}%)
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
