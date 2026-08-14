"use client";
/** Row actions for the report library: export CSV (request → poll →
 * download), duplicate, archive. Run/edit are plain links. */
import { useState } from "react";
import { useRouter } from "next/navigation";

export function ReportActions({
  reportId,
  spec,
  name,
  isOwner,
}: {
  reportId: string;
  spec: unknown;
  name: string;
  isOwner: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function exportCsv() {
    setBusy("export");
    setNote(null);
    try {
      const res = await fetch("/api/insights/export-jobs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ spec, reportId }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "export failed");
      const id = body.export.id as string;
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        const poll = await fetch(`/api/insights/export-jobs/${id}`);
        const st = await poll.json();
        if (st.export?.status === "done") {
          window.location.href = `/api/insights/export-jobs/${id}/download`;
          return;
        }
        if (st.export?.status === "failed") throw new Error(st.export.error ?? "export failed");
      }
      setNote("Export is still running — find it under recent exports shortly.");
    } catch (err) {
      setNote(err instanceof Error ? err.message : "Export failed");
    } finally {
      setBusy(null);
    }
  }

  async function duplicate() {
    setBusy("dup");
    try {
      const res = await fetch("/api/insights/reports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: `${name} (copy)`, spec }),
      });
      if (res.ok) router.refresh();
      else setNote("Duplicate failed");
    } finally {
      setBusy(null);
    }
  }

  async function archive() {
    if (!confirm(`Archive "${name}"? Dashboards using it will show an error until repointed.`)) return;
    setBusy("archive");
    try {
      const res = await fetch(`/api/insights/reports/${reportId}`, { method: "DELETE" });
      if (res.ok) router.refresh();
      else setNote("Archive failed (owner only)");
    } finally {
      setBusy(null);
    }
  }

  const btn = "rounded-md border border-edge px-2 py-1 text-xs text-muted hover:bg-raised disabled:opacity-50";
  return (
    <span className="flex items-center gap-1">
      <button type="button" className={btn} onClick={exportCsv} disabled={busy !== null}>
        {busy === "export" ? "Exporting…" : "CSV"}
      </button>
      <button type="button" className={btn} onClick={duplicate} disabled={busy !== null}>
        {busy === "dup" ? "…" : "Duplicate"}
      </button>
      {isOwner && (
        <button type="button" className={btn} onClick={archive} disabled={busy !== null}>
          Archive
        </button>
      )}
      {note && <span className="text-xs text-warning">{note}</span>}
    </span>
  );
}
