"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export interface PayableDeal {
  id: string;
  name: string;
  schoolName: string;
}

const METHODS = ["check", "ach", "card", "po", "other"] as const;

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Record a collected payment from the Commission page.
 *
 * Payments could previously only be entered from a deal's own page, which
 * meant leaving the screen that actually shows what you are owed. This posts
 * to the SAME endpoint that page uses — `/api/crm/deals/[id]/collections` —
 * so commission maths stays in src/deals/commission.ts alone and the two
 * entry points can never disagree.
 *
 * The excluded-amount fields are here because commission is owed on revenue
 * NET of tax, shipping and pass-through: recording a gross cheque without
 * splitting them out would overstate what is owed, and that error is only
 * caught when someone reconciles months later. */
export function RecordPaymentForm({ deals }: { deals: PayableDeal[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    dealId: deals[0]?.id ?? "",
    amountDollars: "",
    collectedAt: today(),
    method: "",
    reference: "",
    excludedTaxDollars: "",
    excludedShippingDollars: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const toCents = (value: string): number => {
    const n = Math.round(parseFloat(value) * 100);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const amountCents = toCents(form.amountDollars);
    if (!form.dealId) {
      setError("Pick a deal.");
      return;
    }
    if (amountCents <= 0) {
      setError("Enter the amount collected.");
      return;
    }
    setBusy(true);
    setError(null);
    setDone(null);
    const res = await fetch(`/api/crm/deals/${form.dealId}/collections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        amountCents,
        collectedAt: form.collectedAt,
        method: form.method || undefined,
        reference: form.reference.trim() || undefined,
        excludedTaxCents: toCents(form.excludedTaxDollars),
        excludedShippingCents: toCents(form.excludedShippingDollars),
      }),
    });
    setBusy(false);
    if (res.ok) {
      setDone("Payment recorded.");
      setForm({ ...form, amountDollars: "", reference: "", excludedTaxDollars: "", excludedShippingDollars: "" });
      router.refresh();
    } else {
      setError("Couldn't record that payment.");
    }
  }

  const input = "rounded-md border border-edge px-3 py-2 text-sm";

  if (deals.length === 0) {
    return (
      <p className="mb-6 rounded-xl border border-edge bg-surface px-4 py-3 text-sm text-muted">
        No deals to record a payment against yet — commission is calculated from payments collected
        on a deal.
      </p>
    );
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="mb-6 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-hi"
      >
        Record a payment
      </button>
    );
  }

  return (
    <form onSubmit={submit} className="mb-6 rounded-xl border border-edge bg-surface p-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-muted">
          Deal
          <select
            className={`${input} w-72`}
            value={form.dealId}
            onChange={(e) => setForm({ ...form, dealId: e.target.value })}
          >
            {deals.map((d) => (
              <option key={d.id} value={d.id}>
                {d.schoolName} — {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Amount collected ($)
          <input
            className={`${input} w-36`}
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
          Date
          <input
            className={input}
            type="date"
            required
            value={form.collectedAt}
            onChange={(e) => setForm({ ...form, collectedAt: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Method
          <select
            className={input}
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
            className={`${input} w-36`}
            value={form.reference}
            onChange={(e) => setForm({ ...form, reference: e.target.value })}
            placeholder="check #, PO #…"
          />
        </label>
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-muted">
          Tax included ($)
          <input
            className={`${input} w-32`}
            type="number"
            step="0.01"
            min="0"
            value={form.excludedTaxDollars}
            onChange={(e) => setForm({ ...form, excludedTaxDollars: e.target.value })}
            placeholder="0.00"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Shipping included ($)
          <input
            className={`${input} w-32`}
            type="number"
            step="0.01"
            min="0"
            value={form.excludedShippingDollars}
            onChange={(e) => setForm({ ...form, excludedShippingDollars: e.target.value })}
            placeholder="0.00"
          />
        </label>
        <span className="max-w-md text-xs text-muted/80">
          Enter the amount <span className="text-ink/85">net of</span> tax and shipping above, and
          record those separately here — commission is owed on the net, so a gross figure overstates
          what you are due.
        </span>
      </div>

      <div className="mt-4 flex items-center gap-3">
        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-primary px-5 py-2 text-sm font-semibold text-white hover:bg-primary-hi disabled:opacity-50"
        >
          {busy ? "Recording…" : "Record payment"}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="rounded-md border border-edge px-3 py-2 text-sm text-muted"
        >
          Close
        </button>
        {error && <span className="text-sm text-danger">{error}</span>}
        {done && <span className="text-sm text-teal">{done}</span>}
      </div>
    </form>
  );
}
