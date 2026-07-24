"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

const VERDICTS = [
  { value: "useful", label: "Useful" },
  { value: "wrong_account", label: "Wrong account" },
  { value: "wrong_timing", label: "Wrong timing" },
  { value: "bad_evidence", label: "Bad evidence" },
  { value: "duplicate", label: "Duplicate" },
] as const;

type Verdict = (typeof VERDICTS)[number]["value"];

export function ScoreFeedbackButtons({ leadId }: { leadId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(verdict: Verdict) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/crm/leads/${leadId}/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ verdict }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(
          typeof body?.error === "string" ? body.error : `Request failed (${res.status})`,
        );
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit feedback");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted">Score feedback:</span>
        {VERDICTS.map((v) => (
          <button
            key={v.value}
            onClick={() => submit(v.value)}
            disabled={busy}
            className="rounded-md border border-edge px-2.5 py-1 text-xs text-ink/70 hover:bg-raised disabled:opacity-50"
          >
            {v.label}
          </button>
        ))}
      </div>
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}
