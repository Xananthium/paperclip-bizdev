"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** The manual persona override on a contact row. A human's pick always wins:
 * auto-matching only ever fills an EMPTY assignment, so choosing here is
 * permanent until changed, and "Unassigned" re-opens auto-match. */
export function PersonaSelect({
  contactId,
  personaId,
  options,
}: {
  contactId: string;
  personaId: string | null;
  options: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function change(next: string) {
    setBusy(true);
    await fetch(`/api/crm/contacts/${contactId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ personaId: next || null }),
    });
    setBusy(false);
    router.refresh();
  }

  if (options.length === 0) return <span className="text-xs text-muted/70">—</span>;

  return (
    <select
      value={personaId ?? ""}
      disabled={busy}
      onChange={(e) => change(e.target.value)}
      className="max-w-44 rounded-md border border-edge bg-raised/40 px-1.5 py-1 text-xs"
    >
      <option value="">Unassigned</option>
      {options.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
}
