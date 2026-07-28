"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

interface Preview {
  threshold: number;
  qualifyingLeads: number;
  totalLeads: number;
  highestScore: number;
}

export function MinLeadScoreForm({
  initialThreshold,
  canEdit,
}: {
  initialThreshold: number;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [threshold, setThreshold] = useState(initialThreshold);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Live count for the bar currently under the slider — the whole point of
  // this control is that you never pick a number blind.
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      const res = await fetch(`/api/settings/outreach?threshold=${threshold}`);
      if (!res.ok || cancelled) return;
      setPreview(await res.json());
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [threshold]);

  async function save() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/settings/outreach", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ minLeadScoreToDraft: threshold }),
    });
    setBusy(false);
    if (res.ok) {
      setSaved(true);
      router.refresh();
    } else {
      setError(res.status === 403 ? "Only an owner can change this." : "Couldn't save.");
    }
  }

  const freeze = preview !== null && threshold > 0 && preview.qualifyingLeads === 0;
  const unreachable = preview !== null && threshold > preview.highestScore;

  return (
    <div className="mb-6 max-w-2xl rounded-xl border border-edge bg-surface p-5">
      <h2 className="mb-1 font-medium">Minimum score to draft</h2>
      <p className="mb-4 text-sm text-muted">
        Leads scoring below this never get drafted and never reach Approvals. Set it to 0 to draft
        every lead with a contact.
      </p>

      <div className="mb-4 flex items-center gap-4">
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={threshold}
          disabled={!canEdit}
          onChange={(e) => {
            setThreshold(parseInt(e.target.value, 10));
            setSaved(false);
          }}
          className="flex-1 accent-[var(--color-primary)]"
        />
        <input
          type="number"
          min={0}
          max={100}
          value={threshold}
          disabled={!canEdit}
          onChange={(e) => {
            const next = parseInt(e.target.value, 10);
            setThreshold(Number.isFinite(next) ? Math.min(100, Math.max(0, next)) : 0);
            setSaved(false);
          }}
          className="w-20 rounded-md border border-edge px-3 py-2 text-sm"
        />
      </div>

      {preview && (
        <div className="mb-4 rounded-lg border border-edge/60 bg-raised/40 px-4 py-3 text-sm">
          {threshold === 0 ? (
            <span className="text-muted">
              Gate off — all {preview.totalLeads} leads are eligible to draft.
            </span>
          ) : (
            <span className={freeze ? "text-danger" : "text-ink/85"}>
              <span className="font-semibold">{preview.qualifyingLeads}</span> of{" "}
              {preview.totalLeads} leads score {threshold} or higher.
            </span>
          )}
          <div className="mt-1 text-xs text-muted/80">
            Highest score in the database right now: {preview.highestScore}.
          </div>
        </div>
      )}

      {freeze && (
        <p className="mb-4 rounded-lg border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-danger">
          Nothing qualifies at {threshold}. Saving this stops all new outreach.
          {unreachable && (
            <>
              {" "}
              Cold prospects score 0 on Engagement and Relationship until someone replies or meets,
              so a cold lead tops out well below 100 — a bar above {preview!.highestScore} can only
              be cleared after a lead has already engaged.
            </>
          )}
        </p>
      )}

      <div className="flex items-center gap-3">
        <button
          onClick={save}
          disabled={!canEdit || busy}
          className="rounded-md bg-primary px-5 py-2 text-sm font-semibold text-white hover:bg-primary-hi disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save threshold"}
        </button>
        {saved && <span className="text-sm text-teal">Saved.</span>}
        {error && <span className="text-sm text-danger">{error}</span>}
        {!canEdit && <span className="text-sm text-muted">Only an owner can change this.</span>}
      </div>
    </div>
  );
}
