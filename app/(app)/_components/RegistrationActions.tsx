"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** Owner-only accept/reject controls for a pending registration. Mirrors
 * DealStageSelect.tsx's busy/error/router.refresh() pattern. Reject takes
 * an optional reason via a plain `prompt()` — simple and production-ready
 * without a half-built modal for a single optional text field. */
export function RegistrationActions({ registrationId }: { registrationId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function decide(decision: "accept" | "reject", rejectReason?: string) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/crm/registrations/${registrationId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision, ...(rejectReason ? { rejectReason } : {}) }),
    });
    setBusy(false);
    if (res.status === 403) {
      setError("Not authorized to decide this registration.");
      return;
    }
    if (res.status === 409) {
      setError("Already decided.");
      router.refresh();
      return;
    }
    if (!res.ok) {
      setError("Couldn't record the decision.");
      return;
    }
    router.refresh();
  }

  function handleReject() {
    const reason = window.prompt("Reason for rejecting (optional):") ?? undefined;
    void decide("reject", reason && reason.trim().length > 0 ? reason.trim() : undefined);
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => void decide("accept")}
          disabled={busy}
          className="rounded-md border border-teal/40 bg-teal/10 px-3 py-1.5 text-sm font-medium text-teal hover:bg-teal/20 disabled:opacity-50"
        >
          {busy ? "Working…" : "Accept"}
        </button>
        <button
          type="button"
          onClick={handleReject}
          disabled={busy}
          className="rounded-md border border-danger/40 bg-danger/10 px-3 py-1.5 text-sm font-medium text-danger hover:bg-danger/20 disabled:opacity-50"
        >
          {busy ? "Working…" : "Reject"}
        </button>
      </div>
      {error && <span className="text-xs text-danger">{error}</span>}
    </div>
  );
}
