"use client";
/** Dashboard layout editor — deliberately drag-free: add a saved report as
 * a widget, pick its visualization and width, reorder with Up/Down buttons
 * (the keyboard-accessible path IS the path), publish to create an
 * immutable version. */
import { useState } from "react";
import { useRouter } from "next/navigation";

export interface EditorWidget {
  id: string;
  reportId: string;
  reportVersionId: string | null;
  viz: "stat" | "line" | "bar" | "stacked_bar" | "funnel" | "donut" | "table";
  title?: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const inputCls = "rounded-md border border-edge bg-raised px-2 py-1.5 text-sm text-ink";

export function LayoutEditor({
  dashboardId,
  initialWidgets,
  reports,
}: {
  dashboardId: string;
  initialWidgets: EditorWidget[];
  reports: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [widgets, setWidgets] = useState<EditorWidget[]>(initialWidgets);
  const [addReportId, setAddReportId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function move(i: number, dir: -1 | 1) {
    setWidgets((prev) => {
      const next = [...prev];
      const j = i + dir;
      if (j < 0 || j >= next.length) return prev;
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }

  async function publish() {
    setBusy(true);
    setError(null);
    const layout = {
      widgets: widgets.map((w, i) => ({ ...w, x: 0, y: i, h: 4 })),
    };
    const res = await fetch(`/api/insights/dashboards/${dashboardId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ layout }),
    });
    setBusy(false);
    if (!res.ok) {
      const b = await res.json().catch(() => ({}));
      setError(b.detail ?? b.error ?? "Publish failed");
    } else {
      router.push(`/insights/dashboards/${dashboardId}`);
      router.refresh();
    }
  }

  return (
    <div className="rounded-xl border border-edge bg-surface p-4">
      <h2 className="mb-3 text-sm font-medium">Edit layout</h2>
      <ol className="flex flex-col gap-2">
        {widgets.map((w, i) => (
          <li key={w.id} className="flex flex-wrap items-center gap-2 rounded-md border border-edge/60 p-2 text-sm">
            <span className="grow font-medium">
              {reports.find((r) => r.id === w.reportId)?.name ?? "…"}
            </span>
            <label className="flex items-center gap-1 text-xs text-muted">
              viz
              <select
                className={inputCls}
                value={w.viz}
                onChange={(e) =>
                  setWidgets((p) => p.map((x, j) => (j === i ? { ...x, viz: e.target.value as EditorWidget["viz"] } : x)))
                }
              >
                {["table", "stat", "bar", "line", "funnel", "donut"].map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1 text-xs text-muted">
              width
              <select
                className={inputCls}
                value={w.w}
                onChange={(e) => setWidgets((p) => p.map((x, j) => (j === i ? { ...x, w: Number(e.target.value) } : x)))}
              >
                <option value={12}>full</option>
                <option value={6}>half</option>
              </select>
            </label>
            <span className="flex gap-1">
              <button type="button" aria-label="Move up" className="rounded-md border border-edge px-2 py-1 text-xs hover:bg-raised" onClick={() => move(i, -1)}>
                ↑
              </button>
              <button type="button" aria-label="Move down" className="rounded-md border border-edge px-2 py-1 text-xs hover:bg-raised" onClick={() => move(i, 1)}>
                ↓
              </button>
              <button
                type="button"
                aria-label="Remove widget"
                className="rounded-md border border-edge px-2 py-1 text-xs hover:bg-raised"
                onClick={() => setWidgets((p) => p.filter((_, j) => j !== i))}
              >
                ✕
              </button>
            </span>
          </li>
        ))}
        {widgets.length === 0 && <li className="py-4 text-center text-sm text-muted/70">No widgets yet — add a report below.</li>}
      </ol>

      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="flex flex-col text-xs text-muted">
          Add report
          <select className={inputCls} value={addReportId} onChange={(e) => setAddReportId(e.target.value)}>
            <option value="">choose…</option>
            {reports.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="rounded-md border border-edge px-3 py-1.5 text-sm hover:bg-raised"
          onClick={() => {
            if (!addReportId) return;
            setWidgets((p) => [
              ...p,
              {
                id: `w${Date.now()}`,
                reportId: addReportId,
                reportVersionId: null,
                viz: "table",
                x: 0,
                y: p.length,
                w: 12,
                h: 4,
              },
            ]);
            setAddReportId("");
          }}
        >
          + Add widget
        </button>
        <button type="button" onClick={publish} disabled={busy} className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-white disabled:opacity-50">
          {busy ? "Publishing…" : "Publish version"}
        </button>
        {error && <span className="text-xs text-danger">{error}</span>}
      </div>
    </div>
  );
}
