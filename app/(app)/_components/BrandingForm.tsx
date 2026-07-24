"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

interface Props {
  initial: {
    productName: string;
    primaryColor: string;
    accentTeal: string;
    accentAmber: string;
    accentMagenta: string;
    postalAddress: string;
    dailySendCap: number;
    draftScoreThreshold: number;
  };
}

/** Map the API's error codes (see app/api/settings/branding/route.ts) to a
 * human-readable message — the form must never fail silently. */
function friendlyBrandingError(code: string | undefined): string {
  switch (code) {
    case "forbidden":
      return "Only the account owner can change these settings.";
    case "invalid_request":
      return "One of the fields is invalid — check colors and numbers.";
    default:
      return "Save failed — please try again.";
  }
}

export function BrandingForm({ initial }: Props) {
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch("/api/settings/branding", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    setBusy(false);
    if (res.ok) {
      setError(null);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
      router.refresh();
    } else {
      try {
        const data = (await res.json()) as { error?: string };
        setError(friendlyBrandingError(data.error));
      } catch {
        setError(friendlyBrandingError(undefined));
      }
    }
  }

  const field = "mb-4 block text-sm font-medium";
  const input = "mt-1 w-full rounded-md border border-edge px-3 py-2 text-sm";

  const colorField = (label: string, key: "primaryColor" | "accentTeal" | "accentAmber" | "accentMagenta") => (
    <label className="flex flex-col items-center gap-2 text-xs text-muted">
      <input
        type="color"
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        className="h-12 w-12 cursor-pointer rounded-full border-2 border-edge bg-transparent p-0.5"
        style={{ boxShadow: `0 0 14px ${form[key]}55` }}
      />
      {label}
    </label>
  );

  return (
    <form onSubmit={submit} className="max-w-md">
      <label className={field}>
        Product name
        <input
          className={input}
          value={form.productName}
          onChange={(e) => setForm({ ...form, productName: e.target.value })}
        />
      </label>

      <div className="mb-4">
        <span className="text-sm font-medium">Brand colors</span>
        <p className="mb-2 text-xs text-muted">
          Click a swatch to open the color wheel — changes apply across the
          whole app when you save.
        </p>
        <div className="flex gap-5 rounded-xl border border-edge bg-surface p-4">
          {colorField("Primary", "primaryColor")}
          {colorField("Success", "accentTeal")}
          {colorField("Highlight", "accentAmber")}
          {colorField("Alerts", "accentMagenta")}
        </div>
      </div>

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
        className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        {saved ? "Saved ✓" : busy ? "Saving…" : "Save"}
      </button>
      {error && <p className="mt-3 text-sm text-danger">{error}</p>}
    </form>
  );
}
