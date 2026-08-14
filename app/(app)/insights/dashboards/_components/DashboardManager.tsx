"use client";
/** Dashboard list actions + create form. */
import { useState } from "react";
import { useRouter } from "next/navigation";

export function NewDashboardForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className="flex items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return;
        setBusy(true);
        setError(null);
        const res = await fetch("/api/insights/dashboards", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: name.trim(), layout: { widgets: [] } }),
        });
        const body = await res.json();
        setBusy(false);
        if (!res.ok) setError(body.error ?? "Create failed");
        else router.push(`/insights/dashboards/${body.dashboard.id}?edit=1`);
      }}
    >
      <label className="flex flex-col text-xs text-muted">
        New dashboard
        <input
          className="rounded-md border border-edge bg-raised px-2 py-1.5 text-sm text-ink"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Monday revenue review"
        />
      </label>
      <button type="submit" disabled={busy} className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
        Create
      </button>
      {error && <span className="text-xs text-danger">{error}</span>}
    </form>
  );
}
