"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { PARAGRAPH_WORD_MAX } from "@/drafting/style";

export interface DraftTemplateOption {
  id: string;
  key: string;
  variant: number;
  subjectTemplate: string;
}

/** Per-draft controls on the approvals queue: swap the template, rewrite it
 * by hand, then approve or cancel.
 *
 * Both edits are only possible while the draft is pending. Once approved it
 * is queued or gone, and changing it afterwards would mean the thing that
 * was signed off is not the thing that goes out. */
export function DraftActions({
  emailId,
  templates,
  currentTemplateId,
  subject,
  bodyText,
  reachAvailable = false,
}: {
  emailId: string;
  templates: DraftTemplateOption[];
  currentTemplateId: string | null;
  subject: string;
  bodyText: string;
  /** Whether the tenant has an AI provider connected — gates the REACH
   * redraft button, which would only 422 without one. */
  reachAvailable?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [redrafting, setRedrafting] = useState(false);
  const [mode, setMode] = useState<"idle" | "editing">("idle");
  const [draftSubject, setDraftSubject] = useState(subject);
  const [draftBody, setDraftBody] = useState(bodyText);
  const [error, setError] = useState<string | null>(null);

  /** Two model calls (draft + judge) on a free-tier provider — visibly slow,
   * so it gets its own spinner label instead of a generic disabled state. */
  async function redraft() {
    setBusy(true);
    setRedrafting(true);
    setError(null);
    const res = await fetch(`/api/emails/${emailId}/reach-redraft`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    setRedrafting(false);
    if (res.ok) {
      router.refresh();
    } else {
      setError(data.detail ?? "REACH couldn't produce a draft that clears the quality gate.");
    }
  }

  async function act(action: "approve" | "cancel") {
    setBusy(true);
    await fetch(`/api/emails/${emailId}/${action}`, { method: "POST" });
    setBusy(false);
    router.refresh();
  }

  async function patch(payload: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/emails/${emailId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.ok) {
      setMode("idle");
      router.refresh();
    } else {
      setError(data.detail ?? "Couldn't update this draft.");
    }
  }

  const input = "w-full rounded-md border border-edge px-3 py-2 text-sm";

  return (
    <div className="space-y-3">
      {mode === "editing" ? (
        <div className="space-y-2">
          <input
            className={input}
            value={draftSubject}
            onChange={(e) => setDraftSubject(e.target.value)}
            aria-label="Subject"
          />
          <textarea
            className={`${input} min-h-[240px] font-mono text-[13px]`}
            value={draftBody}
            onChange={(e) => setDraftBody(e.target.value)}
            aria-label="Message"
          />
          <p className="text-xs text-muted/80">
            {(() => {
              const w = draftBody.split(/\s+/).filter(Boolean).length;
              const paras = draftBody.split(/\n\s*\n/).filter((p) => p.trim()).length;
              return `${w} words · ${paras} paragraph${paras === 1 ? "" : "s"} — REACH aims for short paragraphs (≤${PARAGRAPH_WORD_MAX} words each). `;
            })()}
            Keep the unsubscribe link and postal address — they are what makes this legal to send.
          </p>
          <div className="flex gap-2">
            <button
              onClick={() => patch({ subject: draftSubject, bodyText: draftBody })}
              disabled={busy}
              className="rounded-md bg-primary px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
            >
              Save changes
            </button>
            <button
              onClick={() => {
                setDraftSubject(subject);
                setDraftBody(bodyText);
                setMode("idle");
              }}
              disabled={busy}
              className="rounded-md border border-edge px-3 py-1.5 text-sm text-muted"
            >
              Discard
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {templates.length > 1 && (
            <select
              className="rounded-md border border-edge px-2 py-1.5 text-xs"
              value={currentTemplateId ?? ""}
              disabled={busy}
              onChange={(e) => e.target.value && patch({ templateId: e.target.value })}
              aria-label="Template for this draft"
            >
              {!currentTemplateId && <option value="">edited by hand</option>}
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.key.replace(/_/g, " ")} · v{t.variant}
                </option>
              ))}
            </select>
          )}
          <button
            onClick={() => {
              // Seed from the CURRENT props, not mount-time state — after a
              // REACH redraft or template swap the refresh updates props but
              // this component is not remounted, so mount-time values are the
              // pre-redraft text.
              setDraftSubject(subject);
              setDraftBody(bodyText);
              setMode("editing");
            }}
            disabled={busy}
            className="rounded-md border border-edge px-3 py-1.5 text-sm text-ink/85 hover:bg-raised disabled:opacity-50"
          >
            Edit draft
          </button>
          {reachAvailable && (
            <button
              onClick={redraft}
              disabled={busy}
              className="rounded-md border border-teal/50 px-3 py-1.5 text-sm text-teal hover:bg-teal/10 disabled:opacity-50"
            >
              {redrafting ? "Drafting…" : "Redraft with REACH"}
            </button>
          )}
          <button
            onClick={() => act("approve")}
            disabled={busy}
            className="rounded-md bg-teal px-3 py-1.5 text-sm font-medium text-white hover:bg-teal/80 disabled:opacity-50"
          >
            Approve &amp; send
          </button>
          <button
            onClick={() => act("cancel")}
            disabled={busy}
            className="rounded-md border border-edge px-3 py-1.5 text-sm text-ink/70 hover:bg-raised disabled:opacity-50"
          >
            Cancel
          </button>
        </div>
      )}
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}
