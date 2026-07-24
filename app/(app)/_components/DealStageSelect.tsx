"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { DEAL_STAGES } from "@/deals/transitions";

export function DealStageSelect({ dealId, stage }: { dealId: string; stage: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function change(next: string) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/crm/deals/${dealId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stage: next }),
    });
    setBusy(false);
    if (res.status === 422) {
      const data = (await res.json().catch(() => ({}))) as { error?: string; missing?: string[] };
      setError(`Missing: ${(data.missing ?? []).join(", ")}`);
      return;
    }
    if (!res.ok) {
      setError("Couldn't update stage.");
      return;
    }
    router.refresh();
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <select
        value={stage}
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
      {error && <span className="text-xs text-danger">{error}</span>}
    </div>
  );
}
