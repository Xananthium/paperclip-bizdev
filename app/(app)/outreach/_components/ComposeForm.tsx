"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

interface ContactHit {
  id: string;
  name: string | null;
  title: string | null;
  email: string;
  schoolName: string;
  state: string | null;
  personaName?: string | null;
}

/** Compose a one-off email.
 *
 * The recipient is chosen from contacts we already hold rather than typed
 * freely: every address in this system is traceable to a page someone can
 * open, and a free-text "To" field would be the one hole in that. */
export interface TemplateChoice {
  id: string;
  key: string;
  variant: number;
  subjectTemplate: string;
}

export function ComposeForm({
  postalAddress,
  templates,
  initialContact,
  accountNoun,
}: {
  postalAddress: string;
  templates: TemplateChoice[];
  initialContact?: ContactHit | null;
  accountNoun: string;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<ContactHit[]>([]);
  const [picked, setPicked] = useState<ContactHit | null>(initialContact ?? null);
  const [templateId, setTemplateId] = useState("");
  const [loadingTemplate, setLoadingTemplate] = useState(false);
  const [subject, setSubject] = useState("");
  const [bodyText, setBodyText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    if (picked || query.trim().length < 2) {
      setHits([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const res = await fetch(`/api/crm/contacts?q=${encodeURIComponent(query.trim())}`);
      if (!res.ok || cancelled) return;
      const data = await res.json();
      setHits(data.contacts ?? []);
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, picked]);

  /** Fill the editor from a template rendered against THIS prospect — the
   * same slot builder the pipeline uses, so what you see is what it writes.
   * Still fully editable afterwards; a template is a starting point. */
  async function applyTemplate(id: string) {
    setTemplateId(id);
    if (!id || !picked) return;
    setLoadingTemplate(true);
    setError(null);
    const res = await fetch("/api/crm/emails/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contactId: picked.id, templateId: id }),
    });
    setLoadingTemplate(false);
    if (res.ok) {
      const data = await res.json();
      setSubject(data.subject);
      setBodyText(data.bodyText);
      if (!data.ok) {
        setError(`Template needs data we do not have: ${data.missingSlots.join(", ")}`);
      }
    } else {
      setError("Couldn't render that template.");
    }
  }

  async function submit(sendNow: boolean) {
    if (!picked) {
      setError("Pick a recipient first.");
      return;
    }
    setBusy(true);
    setError(null);
    setDone(null);
    const res = await fetch("/api/crm/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contactId: picked.id, subject, bodyText, sendNow }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.ok) {
      setDone(data.note ?? "Saved.");
      setSubject("");
      setBodyText("");
      setPicked(null);
      setQuery("");
      router.refresh();
    } else {
      setError(data.detail ?? "Couldn't save that email.");
    }
  }

  const input = "w-full rounded-md border border-edge px-3 py-2 text-sm";

  return (
    <div className="max-w-3xl space-y-4">
      <div>
        <label className="mb-1 block text-xs text-muted">To</label>
        {picked ? (
          <div className="flex items-center justify-between rounded-md border border-edge bg-raised/40 px-3 py-2 text-sm">
            <span>
              <span className="text-ink/90">{picked.name ?? picked.email}</span>
              {picked.title && <span className="text-muted"> · {picked.title}</span>}
              {picked.personaName && (
                <span className="ml-2 rounded-full bg-raised px-2 py-0.5 text-[11px] text-muted">
                  {picked.personaName}
                </span>
              )}
              <span className="text-muted">
                {" "}
                · {picked.schoolName}
                {picked.state ? `, ${picked.state}` : ""}
              </span>
              <div className="text-xs text-muted/80">{picked.email}</div>
            </span>
            <button
              onClick={() => setPicked(null)}
              className="text-xs text-muted hover:text-danger"
            >
              change
            </button>
          </div>
        ) : (
          <>
            <input
              className={input}
              placeholder={`Search a ${accountNoun}, person or address...`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {hits.length > 0 && (
              <div className="mt-1 max-h-56 overflow-y-auto rounded-md border border-edge bg-surface">
                {hits.map((h) => (
                  <button
                    key={h.id}
                    onClick={() => {
                      setPicked(h);
                      setHits([]);
                    }}
                    className="block w-full px-3 py-2 text-left text-sm hover:bg-raised"
                  >
                    <span className="text-ink/90">{h.name ?? h.email}</span>
                    {h.title && <span className="text-muted"> · {h.title}</span>}
                    <div className="text-xs text-muted/80">
                      {h.email} · {h.schoolName}
                    </div>
                  </button>
                ))}
              </div>
            )}
            {query.trim().length >= 2 && hits.length === 0 && (
              <p className="mt-1 text-xs text-muted/80">
                No sendable contact matches. Only verbatim-found addresses at accounts still in
                play can be emailed.
              </p>
            )}
          </>
        )}
      </div>

      {templates.length > 0 && (
        <div>
          <label className="mb-1 block text-xs text-muted">
            Start from a template {picked ? "" : "(pick a recipient first)"}
          </label>
          <select
            className={input}
            value={templateId}
            disabled={!picked || loadingTemplate}
            onChange={(e) => applyTemplate(e.target.value)}
          >
            <option value="">Write from scratch</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.key.replace(/_/g, " ")} · v{t.variant} — {t.subjectTemplate}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-muted/80">
            {loadingTemplate
              ? "Rendering with this prospect's research…"
              : "Filled with this prospect's real research, then yours to edit."}
          </p>
        </div>
      )}

      <div>
        <label className="mb-1 block text-xs text-muted">Subject</label>
        <input
          className={input}
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          placeholder="Quick question for..."
        />
      </div>

      <div>
        <label className="mb-1 block text-xs text-muted">Message</label>
        <textarea
          className={`${input} min-h-[220px] font-mono text-[13px]`}
          value={bodyText}
          onChange={(e) => setBodyText(e.target.value)}
          placeholder={"Hi …\n\n"}
        />
        <p className="mt-1 text-xs text-muted/80">
          An unsubscribe link{postalAddress ? " and your postal address" : ""} are added
          automatically — commercial email needs both, and a footer you have to remember is one
          that eventually goes missing.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={() => submit(true)}
          disabled={busy || !picked}
          className="rounded-md bg-primary px-5 py-2 text-sm font-semibold text-white hover:bg-primary-hi disabled:opacity-50"
        >
          {busy ? "Working…" : "Send"}
        </button>
        <button
          onClick={() => submit(false)}
          disabled={busy || !picked}
          className="rounded-md border border-edge px-4 py-2 text-sm text-ink/85 hover:bg-raised disabled:opacity-50"
        >
          Save to Approvals
        </button>
        {error && <span className="text-sm text-danger">{error}</span>}
        {done && <span className="text-sm text-teal">{done}</span>}
      </div>
    </div>
  );
}
