"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function CreateDealButton({
  schoolId,
  leadId,
  schoolName,
}: {
  schoolId: string;
  leadId: string;
  schoolName: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/crm/deals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ schoolId, leadId, name: schoolName }),
    });
    if (res.ok) {
      const data = (await res.json()) as { deal: { id: string } };
      router.push(`/deals/${data.deal.id}`);
    } else {
      setBusy(false);
      setError("Couldn't create deal.");
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={create}
        disabled={busy}
        className="rounded-md border border-edge px-3 py-1.5 text-sm text-ink/85 hover:bg-raised disabled:opacity-50"
      >
        {busy ? "Creating…" : "Create deal"}
      </button>
      {error && <span className="text-xs text-danger">{error}</span>}
    </div>
  );
}
