"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { DEAL_STAGES } from "@/deals/transitions";

/** Matches the deals.lossReason column enum (and the PATCH route's zod
 * schema) — the closed_lost gate requires one, and this picker is the only
 * way the UI can supply it. Every loss recorded here is training data for
 * "what predicts wins", so the labels are phrased as the real-world causes. */
const LOSS_REASONS: { value: string; label: string }[] = [
  { value: "no_budget", label: "No budget" },
  { value: "lost_to_competitor", label: "Lost to competitor" },
  { value: "no_decision", label: "No decision / went quiet" },
  { value: "timing", label: "Bad timing — revisit later" },
  { value: "disqualified", label: "Disqualified (not a fit)" },
  { value: "other", label: "Other" },
];

export function DealStageSelect({ dealId, stage }: { dealId: string; stage: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // closed_lost is a two-step move: pick the stage, then say why.
  const [pendingLoss, setPendingLoss] = useState(false);
  const [lossReason, setLossReason] = useState<string>("");

  async function patch(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/crm/deals/${dealId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setBusy(false);
    if (res.status === 422) {
      const data = (await res.json().catch(() => ({}))) as { error?: string; missing?: string[] };
      setError(`Missing: ${(data.missing ?? []).join(", ")}`);
      return false;
    }
    if (!res.ok) {
      setError("Couldn't update stage.");
      return false;
    }
    router.refresh();
    return true;
  }

  async function change(next: string) {
    if (next === "closed_lost") {
      setPendingLoss(true);
      setError(null);
      return;
    }
    setPendingLoss(false);
    await patch({ stage: next });
  }

  async function confirmLoss() {
    if (!lossReason) {
      setError("Pick a loss reason first.");
      return;
    }
    const ok = await patch({ stage: "closed_lost", lossReason });
    if (ok) setPendingLoss(false);
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <select
        value={pendingLoss ? "closed_lost" : stage}
        disabled={busy}
        onChange={(e) => change(e.target.value)}
        className="rounded-md border border-edge px-2 py-1 text-sm"
      >
        {DEAL_STAGES.map((s) => (
          <option key={s} value={s}>
            {s.replace(/_/g, " ")}
          </option>
        ))}
      </select>
      {pendingLoss && (
        <div className="flex items-center gap-1">
          <select
            value={lossReason}
            disabled={busy}
            onChange={(e) => setLossReason(e.target.value)}
            className="rounded-md border border-edge px-2 py-1 text-xs"
          >
            <option value="">Why was it lost?</option>
            {LOSS_REASONS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={busy}
            onClick={confirmLoss}
            className="rounded-md bg-danger/20 px-2 py-1 text-xs text-danger hover:bg-danger/30 disabled:opacity-50"
          >
            Mark lost
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setPendingLoss(false);
              setLossReason("");
              setError(null);
            }}
            className="rounded-md border border-edge px-2 py-1 text-xs text-muted hover:bg-raised"
          >
            Cancel
          </button>
        </div>
      )}
      {error && <span className="text-xs text-danger">{error}</span>}
    </div>
  );
}
