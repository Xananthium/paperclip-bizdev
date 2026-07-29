"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export interface BatchCandidate {
  contactId: string;
  contactName: string | null;
  contactTitle: string | null;
  email: string;
  schoolName: string;
  state: string | null;
  score: number;
  hasDraft: boolean;
}

export interface TemplateOption {
  id: string;
  key: string;
  variant: number;
  subjectTemplate: string;
}

/** Pick one template, tick the prospects, queue them.
 *
 * Each recipient's email is rendered against THEIR OWN research, so this is
 * not one body copied forty times — the evidence sentence is built from the
 * signals detected on that school. */
export function BatchComposer({
  candidates,
  templates,
  hasMailbox,
}: {
  candidates: BatchCandidate[];
  templates: TemplateOption[];
  hasMailbox: boolean;
}) {
  const router = useRouter();
  const [templateId, setTemplateId] = useState(templates[0]?.id ?? "");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    created: number;
    skipped: { school: string; reason: string }[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectable = candidates.filter((c) => !c.hasDraft);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function submit(sendNow: boolean) {
    if (selected.size === 0) {
      setError("Tick at least one prospect.");
      return;
    }
    setBusy(true);
    setError(null);
    setResult(null);
    const res = await fetch("/api/crm/emails/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ templateId, contactIds: [...selected], sendNow }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.ok) {
      setResult(data);
      setSelected(new Set());
      router.refresh();
    } else {
      setError(data.detail ?? "Couldn't prepare that batch.");
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-muted">
          Template
          <select
            className="w-96 rounded-md border border-edge px-3 py-2 text-sm"
            value={templateId}
            onChange={(e) => setTemplateId(e.target.value)}
          >
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.key.replace(/_/g, " ")} · v{t.variant} — {t.subjectTemplate}
              </option>
            ))}
          </select>
        </label>
        <div className="flex gap-2 text-xs">
          <button
            onClick={() => setSelected(new Set(selectable.map((c) => c.contactId)))}
            className="rounded-md border border-edge px-3 py-2 text-muted hover:bg-raised"
          >
            Select all ({selectable.length})
          </button>
          <button
            onClick={() => setSelected(new Set())}
            className="rounded-md border border-edge px-3 py-2 text-muted hover:bg-raised"
          >
            Clear
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={() => submit(false)}
          disabled={busy || selected.size === 0}
          className="rounded-md bg-primary px-5 py-2 text-sm font-semibold text-white hover:bg-primary-hi disabled:opacity-50"
        >
          {busy ? "Preparing…" : `Prepare ${selected.size} for approval`}
        </button>
        <button
          onClick={() => submit(true)}
          disabled={busy || selected.size === 0 || !hasMailbox}
          title={hasMailbox ? undefined : "No mailbox connected"}
          className="rounded-md border border-edge px-4 py-2 text-sm text-ink/85 hover:bg-raised disabled:opacity-50"
        >
          Send {selected.size} now
        </button>
        {error && <span className="text-sm text-danger">{error}</span>}
      </div>

      {result && (
        <div className="rounded-xl border border-edge bg-surface p-4 text-sm">
          <p className="text-teal">{result.created} email(s) created.</p>
          {result.skipped.length > 0 && (
            <>
              <p className="mt-2 text-muted">
                {result.skipped.length} skipped — listed rather than dropped quietly, so you know
                exactly who was not contacted:
              </p>
              <ul className="mt-1 space-y-0.5 text-xs text-muted/85">
                {result.skipped.map((s, i) => (
                  <li key={i}>
                    {s.school} — {s.reason}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-edge bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-raised/40 text-left text-muted">
              <tr>
                <th className="w-10 px-4 py-2"></th>
                <th className="px-4 py-2">Prospect</th>
                <th className="px-4 py-2">Contact</th>
                <th className="px-4 py-2 text-right">Score</th>
              </tr>
            </thead>
            <tbody>
              {candidates.map((c) => (
                <tr
                  key={c.contactId}
                  className={`border-t border-edge/60 first:border-t-0 ${
                    c.hasDraft ? "opacity-50" : ""
                  }`}
                >
                  <td className="px-4 py-2">
                    <input
                      type="checkbox"
                      checked={selected.has(c.contactId)}
                      disabled={c.hasDraft}
                      onChange={() => toggle(c.contactId)}
                      aria-label={`Include ${c.schoolName}`}
                    />
                  </td>
                  <td className="px-4 py-2">
                    {c.schoolName}
                    {c.state ? <span className="text-muted"> · {c.state}</span> : null}
                    {c.hasDraft && (
                      <span className="ml-2 text-xs text-amber">already awaiting approval</span>
                    )}
                  </td>
                  <td className="px-4 py-2">
                    <span className="text-ink/85">{c.contactName ?? c.email}</span>
                    {c.contactTitle && <span className="text-muted"> · {c.contactTitle}</span>}
                    <div className="text-xs text-muted/80">{c.email}</div>
                  </td>
                  <td className="px-4 py-2 text-right font-medium">{c.score}</td>
                </tr>
              ))}
              {candidates.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-muted/70">
                    No prospects with a sendable contact yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
