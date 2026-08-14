/** Funnel: ordered stages as narrowing bars with absolute counts and
 * stage-to-stage conversion. Requires ordered lifecycle stages — never
 * built from an unordered snapshot (the caller supplies the order). */
export interface FunnelStage {
  label: string;
  count: number;
}

export function Funnel({ stages, emptyText = "Nothing here yet." }: { stages: FunnelStage[]; emptyText?: string }) {
  const visible = stages.filter((s) => s.count > 0 || stages.some((x) => x.count > 0));
  if (!visible.length || stages.every((s) => s.count === 0)) {
    return <p className="py-6 text-center text-sm text-muted/70">{emptyText}</p>;
  }
  const max = Math.max(...stages.map((s) => s.count), 1);
  return (
    <ol className="flex flex-col gap-1.5">
      {stages.map((s, i) => {
        const prev = i > 0 ? stages[i - 1].count : null;
        const conv = prev && prev > 0 ? `${((s.count / prev) * 100).toFixed(0)}%` : null;
        return (
          <li key={s.label} className="grid grid-cols-[minmax(110px,32%)_1fr_auto] items-center gap-2 text-sm">
            <span className="truncate text-ink/85" title={s.label}>
              {s.label}
            </span>
            <span className="h-4 overflow-hidden rounded-sm bg-raised" aria-hidden="true">
              <span
                className="block h-full rounded-sm bg-primary/70"
                style={{ width: `${Math.max(2, (s.count / max) * 100)}%` }}
              />
            </span>
            <span className="tabular-nums text-ink">
              {s.count.toLocaleString()}
              {conv && <span className="ml-1 text-xs text-muted/70">({conv} of prior)</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
