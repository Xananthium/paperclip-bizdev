"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** The precise form of "bad evidence" feedback: veto ONE quote instead of
 * penalising the whole account. Removes it from scoring and REACH evidence
 * (a rescore is enqueued server-side). */
export function InvalidateSignalButton({ signalId }: { signalId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  async function invalidate() {
    setBusy(true);
    const res = await fetch(`/api/crm/signals/${signalId}`, { method: "PATCH" });
    setBusy(false);
    setConfirming(false);
    if (res.ok) router.refresh();
  }

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="text-xs text-muted/70 hover:text-danger"
        title="Mark this evidence as wrong — removes it from the score and from drafts"
      >
        mark wrong
      </button>
    );
  }
  return (
    <span className="inline-flex items-center gap-1">
      <button
        type="button"
        disabled={busy}
        onClick={invalidate}
        className="rounded-md bg-danger/20 px-2 py-0.5 text-xs text-danger hover:bg-danger/30 disabled:opacity-50"
      >
        confirm
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => setConfirming(false)}
        className="text-xs text-muted hover:underline"
      >
        keep
      </button>
    </span>
  );
}
