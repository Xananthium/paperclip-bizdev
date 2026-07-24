"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

const METHODS = ["check", "ach", "card", "po", "other"] as const;

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function CollectionForm({ dealId }: { dealId: string }) {
  const router = useRouter();
  const [form, setForm] = useState({
    amountDollars: "",
    collectedAt: today(),
    method: "",
    reference: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const amountCents = Math.round(parseFloat(form.amountDollars) * 100);
    if (!form.amountDollars.trim() || !Number.isFinite(amountCents) || amountCents <= 0) {
      setError("Enter a valid amount.");
      return;
    }
    if (!form.collectedAt) {
      setError("Collected date is required.");
      return;
    }

    setBusy(true);
    setError(null);
    const res = await fetch(`/api/crm/deals/${dealId}/collections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        amountCents,
        collectedAt: form.collectedAt,
        method: form.method || undefined,
        reference: form.reference.trim() || undefined,
      }),
    });
    setBusy(false);
    if (res.ok) {
      setForm({ amountDollars: "", collectedAt: today(), method: "", reference: "" });
      router.refresh();
    } else {
      setError("Couldn't record the collection.");
    }
  }

  const input = "rounded-md border border-edge px-3 py-2 text-sm";

  return (
    <form
      onSubmit={submit}
      className="mb-6 flex flex-col gap-3 rounded-xl border border-edge bg-surface p-4 md:flex-row md:flex-wrap md:items-end"
    >
      <label className="flex flex-col gap-1 text-xs text-muted">
        Amount ($)
        <input
          className={`${input} w-full md:w-32`}
          type="number"
          step="0.01"
          min="0.01"
          required
          value={form.amountDollars}
          onChange={(e) => setForm({ ...form, amountDollars: e.target.value })}
          placeholder="0.00"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Collected date
        <input
          className={`${input} w-full md:w-auto`}
          type="date"
          required
          value={form.collectedAt}
          onChange={(e) => setForm({ ...form, collectedAt: e.target.value })}
        />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Method
        <select
          className={`${input} w-full md:w-auto`}
          value={form.method}
          onChange={(e) => setForm({ ...form, method: e.target.value })}
        >
          <option value="">—</option>
          {METHODS.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Reference
        <input
          className={`${input} w-full md:w-40`}
          value={form.reference}
          onChange={(e) => setForm({ ...form, reference: e.target.value })}
          placeholder="check #, PO #…"
        />
      </label>
      <button
        type="submit"
        disabled={busy}
        className="w-full rounded-md bg-primary px-5 py-2 text-sm font-semibold text-white hover:bg-primary-hi disabled:opacity-50 md:w-auto"
      >
        {busy ? "Recording…" : "Record collection"}
      </button>
      {error && <span className="text-sm text-danger">{error}</span>}
    </form>
  );
}
