"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

interface Props {
  initialRateBps: number;
  canEdit: boolean;
}

export function CommissionRateForm({ initialRateBps, canEdit }: Props) {
  const router = useRouter();
  const [percent, setPercent] = useState(initialRateBps / 100);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      setResult("✕ Rate must be between 0% and 100%");
      return;
    }
    setBusy(true);
    setResult(null);
    const rateBps = Math.round(percent * 100);
    const res = await fetch("/api/settings/commission", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rateBps }),
    });
    setBusy(false);
    const data = await res.json().catch(() => ({}));
    setResult(res.ok ? "✓ Commission rate saved" : `✕ ${data.error ?? "Failed"}`);
    router.refresh();
  }

  const input = "mt-1 w-full rounded-md border border-edge px-3 py-2 text-sm";
  const field = "mb-4 block text-sm font-medium";

  return (
    <div className="max-w-xl space-y-6">
      <form onSubmit={submit} className="rounded-xl border border-edge bg-surface p-5">
        <h2 className="mb-1 font-medium">Default commission rate</h2>
        <p className="mb-4 text-xs text-muted">
          Applied to any deal collection that doesn&apos;t have its own rate
          locked in at time of payment. Changing this never retroactively
          alters commission already earned on past collections.
        </p>

        <label className={field}>
          Rate (%)
          <input
            className={input}
            type="number"
            min={0}
            max={100}
            step={0.01}
            required
            value={percent}
            disabled={!canEdit}
            onChange={(e) => setPercent(Number(e.target.value))}
          />
        </label>

        <button
          type="submit"
          disabled={!canEdit || busy}
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hi disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save"}
        </button>

        {!canEdit && (
          <p className="mt-3 text-xs text-muted">Only the workspace owner can change this.</p>
        )}
        {result && (
          <p className={`mt-3 text-sm ${result.startsWith("✓") ? "text-teal" : "text-danger"}`}>
            {result}
          </p>
        )}
      </form>
    </div>
  );
}
