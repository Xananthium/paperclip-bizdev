"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

interface Props {
  initial: {
    enabled: boolean;
    limit: number;
    timezone: string;
    /** True when tenants.settings.timezone is unset and we are showing the
     * America/New_York fallback — worth saying out loud, because the whole
     * schedule hangs off it. */
    timezoneIsDefault: boolean;
  };
  nextRun: string | null;
  canEdit: boolean;
  accountNounPlural?: string;
}

/** Common US zones plus whatever the tenant already has. Not exhaustive by
 * design — a free-text zone is a typo waiting to silently move the sweep,
 * and the API rejects unknown zones anyway. */
const ZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Phoenix",
  "America/Los_Angeles",
  "America/Anchorage",
  "Pacific/Honolulu",
  "UTC",
];

export function DiscoveryScheduleForm({
  initial,
  nextRun,
  canEdit,
  accountNounPlural = "schools",
}: Props) {
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const zones = ZONES.includes(initial.timezone) ? ZONES : [initial.timezone, ...ZONES];

  async function save(patch: Partial<typeof form>) {
    setBusy(true);
    setResult(null);
    const next = { ...form, ...patch };
    setForm(next);
    const res = await fetch("/api/settings/discovery", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        enabled: next.enabled,
        limit: next.limit,
        timezone: next.timezone,
      }),
    });
    setBusy(false);
    const data = await res.json().catch(() => ({}));
    setResult(res.ok ? "✓ Saved" : `✕ ${data.error ?? "Failed"}`);
    router.refresh();
  }

  async function runNow() {
    setBusy(true);
    setResult(null);
    const res = await fetch("/api/settings/discovery", { method: "POST" });
    setBusy(false);
    const data = await res.json().catch(() => ({}));
    setResult(
      res.ok
        ? "✓ Queued — the worker picks it up within seconds. Reload for results."
        : `✕ ${data.error ?? "Failed"}`,
    );
    router.refresh();
  }

  const input = "mt-1 w-full rounded-md border border-edge px-3 py-2 text-sm";

  return (
    <section className="max-w-xl rounded-xl border border-edge bg-surface p-5">
      <h2 className="mb-1 font-medium">Daily sweep</h2>
      <p className="mb-4 text-xs text-muted">
        Every run schedules the next one, so the switch below is the schedule —
        turning it off stops the chain, turning it on starts a new link.
      </p>

      <label className="mb-4 flex items-center gap-3 text-sm font-medium">
        <input
          type="checkbox"
          checked={form.enabled}
          disabled={!canEdit || busy}
          onChange={(e) => save({ enabled: e.target.checked })}
          className="h-4 w-4 accent-[var(--primary)]"
        />
        Run discovery automatically, every day at 06:00 local
      </label>

      <div className="mb-4 rounded-md border border-edge px-3 py-2 text-xs">
        {form.enabled ? (
          nextRun ? (
            <>
              <span className="text-muted">Next scheduled run </span>
              <span className="font-medium text-teal">
                {new Date(nextRun).toLocaleString("en-US", {
                  dateStyle: "medium",
                  timeStyle: "short",
                  timeZone: form.timezone,
                })}
              </span>
              <span className="text-muted"> ({form.timezone})</span>
            </>
          ) : (
            <span className="text-danger">
              ✕ Nothing is queued. Discovery is switched on but the chain has no
              pending link — toggle it off and on to re-start it.
            </span>
          )
        ) : (
          <span className="text-muted">Switched off — nothing is scheduled.</span>
        )}
      </div>

      <label className="mb-4 block text-sm font-medium">
        Timezone
        <select
          className={input}
          value={form.timezone}
          disabled={!canEdit || busy}
          onChange={(e) => save({ timezone: e.target.value })}
        >
          {zones.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </select>
        {form.timezoneIsDefault && (
          <span className="mt-1 block text-xs text-muted">
            Not set for this workspace — defaulting to America/New_York.
          </span>
        )}
      </label>

      <label className="mb-4 block text-sm font-medium">
        New {accountNounPlural} evaluated per run
        <input
          type="number"
          min={1}
          max={500}
          className={input}
          value={form.limit}
          disabled={!canEdit || busy}
          onChange={(e) => setForm({ ...form, limit: Number(e.target.value) })}
          onBlur={() => save({})}
        />
        <span className="mt-1 block text-xs text-muted">
          Already-judged {accountNounPlural} are skipped before any work happens, so this
          caps only the genuinely new ones.
        </span>
      </label>

      <button
        type="button"
        onClick={runNow}
        disabled={!canEdit || busy || !form.enabled}
        className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hi disabled:opacity-50"
      >
        {busy ? "Working…" : "Run discovery now"}
      </button>

      {!canEdit && (
        <p className="mt-3 text-xs text-muted">Only the workspace owner can change this.</p>
      )}
      {result && (
        <p className={`mt-3 text-sm ${result.startsWith("✓") ? "text-teal" : "text-danger"}`}>
          {result}
        </p>
      )}
    </section>
  );
}
