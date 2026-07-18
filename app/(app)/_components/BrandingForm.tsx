"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

interface Props {
  initial: {
    productName: string;
    primaryColor: string;
    postalAddress: string;
    dailySendCap: number;
    draftScoreThreshold: number;
  };
}

export function BrandingForm({ initial }: Props) {
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await fetch("/api/settings/branding", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    setBusy(false);
    if (res.ok) {
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
      router.refresh();
    }
  }

  const field = "mb-4 block text-sm font-medium";
  const input = "mt-1 w-full rounded-md border border-zinc-300 px-3 py-2 text-sm";

  return (
    <form onSubmit={submit} className="max-w-md">
      <label className={field}>
        Product name (white-label)
        <input
          className={input}
          value={form.productName}
          onChange={(e) => setForm({ ...form, productName: e.target.value })}
        />
      </label>
      <label className={field}>
        Primary color
        <input
          className={input}
          value={form.primaryColor}
          onChange={(e) => setForm({ ...form, primaryColor: e.target.value })}
          placeholder="#4f46e5"
        />
      </label>
      <label className={field}>
        Postal address (required in outreach footers — CAN-SPAM)
        <input
          className={input}
          value={form.postalAddress}
          onChange={(e) => setForm({ ...form, postalAddress: e.target.value })}
          placeholder="123 Main St, City, ST 00000"
        />
      </label>
      <label className={field}>
        Daily send cap
        <input
          type="number"
          className={input}
          value={form.dailySendCap}
          onChange={(e) => setForm({ ...form, dailySendCap: Number(e.target.value) })}
        />
      </label>
      <label className={field}>
        Draft score threshold (leads below this never get drafts)
        <input
          type="number"
          className={input}
          value={form.draftScoreThreshold}
          onChange={(e) =>
            setForm({ ...form, draftScoreThreshold: Number(e.target.value) })
          }
        />
      </label>
      <button
        type="submit"
        disabled={busy}
        className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        {saved ? "Saved ✓" : busy ? "Saving…" : "Save"}
      </button>
    </form>
  );
}
