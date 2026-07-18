"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const STAGES = [
  "new", "crawled", "qualified", "contacts_found", "drafted",
  "approved", "sent", "replied", "won", "lost",
];

export function StageSelect({ leadId, stage }: { leadId: string; stage: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function change(next: string) {
    setBusy(true);
    await fetch(`/api/crm/leads/${leadId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stage: next }),
    });
    setBusy(false);
    router.refresh();
  }

  return (
    <select
      value={stage}
      disabled={busy}
      onChange={(e) => change(e.target.value)}
      className="rounded-md border border-zinc-300 px-2 py-1 text-sm"
    >
      {STAGES.map((s) => (
        <option key={s} value={s}>
          {s}
        </option>
      ))}
    </select>
  );
}
