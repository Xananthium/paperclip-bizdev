"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

const STATUSES = ["prospect", "contacted", "quoted", "booked", "passed"] as const;

export function RaceEventStatusSelect({
  eventId,
  status,
}: {
  eventId: string;
  status: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function change(next: string) {
    if (next === status) return;
    setBusy(true);
    const res = await fetch(`/api/crm/events/${eventId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: next }),
    });
    setBusy(false);
    if (res.ok) router.refresh();
  }

  return (
    <select
      className="rounded-md border border-edge bg-surface px-2 py-1 text-xs"
      value={status}
      disabled={busy}
      onChange={(e) => change(e.target.value)}
    >
      {STATUSES.map((s) => (
        <option key={s} value={s}>
          {s}
        </option>
      ))}
    </select>
  );
}
