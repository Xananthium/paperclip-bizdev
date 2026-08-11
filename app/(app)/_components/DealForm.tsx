"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function DealForm({
  schools,
  accountNoun = "School",
}: {
  schools: { id: string; name: string }[];
  accountNoun?: string;
}) {
  const router = useRouter();
  const [form, setForm] = useState({
    schoolId: schools[0]?.id ?? "",
    name: "",
    valueDollars: "",
    expectedCloseDate: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.schoolId || !form.name.trim()) return;
    setBusy(true);
    setError(null);

    const dealValueCents =
      form.valueDollars.trim() !== "" ? Math.round(parseFloat(form.valueDollars) * 100) : undefined;

    const res = await fetch("/api/crm/deals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        schoolId: form.schoolId,
        name: form.name.trim(),
        dealValueCents,
        expectedCloseDate: form.expectedCloseDate || undefined,
      }),
    });
    setBusy(false);
    if (res.ok) {
      const data = (await res.json()) as { deal: { id: string } };
      router.push(`/deals/${data.deal.id}`);
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error === "not_found" ? `That ${accountNoun.toLowerCase()} couldn't be found.` : "Couldn't create the deal.");
    }
  }

  const input = "rounded-md border border-edge px-3 py-2 text-sm";

  return (
    <form
      onSubmit={submit}
      className="glow-primary mb-6 flex flex-col gap-3 rounded-xl border border-edge bg-surface p-4 md:flex-row md:flex-wrap md:items-end"
    >
      <label className="flex flex-col gap-1 text-xs text-muted">
        {accountNoun}
        <select
          className={`${input} w-full md:w-56`}
          required
          value={form.schoolId}
          onChange={(e) => setForm({ ...form, schoolId: e.target.value })}
        >
          {schools.map((school) => (
            <option key={school.id} value={school.id}>
              {school.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Deal name
        <input
          className={`${input} w-full md:w-56`}
          required
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          placeholder="Fall program rollout"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Value ($)
        <input
          className={`${input} w-full md:w-32`}
          type="number"
          step="0.01"
          min="0"
          value={form.valueDollars}
          onChange={(e) => setForm({ ...form, valueDollars: e.target.value })}
          placeholder="0.00"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Expected close
        <input
          className={`${input} w-full md:w-auto`}
          type="date"
          value={form.expectedCloseDate}
          onChange={(e) => setForm({ ...form, expectedCloseDate: e.target.value })}
        />
      </label>
      <button
        type="submit"
        disabled={busy || !form.schoolId}
        className="w-full rounded-md bg-primary px-5 py-2 text-sm font-semibold text-white hover:bg-primary-hi disabled:opacity-50 md:w-auto"
      >
        {busy ? "Creating…" : "Create deal"}
      </button>
      {error && <span className="text-sm text-danger">{error}</span>}
    </form>
  );
}
