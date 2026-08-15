"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** The two things a person can do about an account with no contact:
 * point us at the athletics site, or type in a contact they found
 * themselves. Both are deliberately small — this is a worklist, not a
 * data-entry system. */
const DISQUALIFY_REASONS = [
  { value: "closed", label: "Closed / no longer operating" },
  { value: "not_a_fit", label: "Not a fit for the offer" },
  { value: "out_of_territory", label: "Outside our territory" },
  { value: "do_not_contact", label: "Asked not to be contacted" },
  { value: "duplicate", label: "Duplicate of another account" },
  { value: "other", label: "Other" },
];

export function GapActions({
  schoolId,
  schoolName,
  athleticsUrl,
  disqualifiedReason,
  education = true,
}: {
  schoolId: string;
  schoolName: string;
  athleticsUrl: string | null;
  disqualifiedReason?: string | null;
  /** Education packs get the athletics-site action; business packs don't. */
  education?: boolean;
}) {
  const router = useRouter();
  const reasons = education
    ? [
        DISQUALIFY_REASONS[0],
        { value: "no_program", label: "No athletics or esports program" },
        ...DISQUALIFY_REASONS.slice(1),
      ]
    : DISQUALIFY_REASONS;
  const [open, setOpen] = useState<"none" | "athletics" | "contact" | "disqualify">("none");
  const [reason, setReason] = useState(reasons[0].value);
  const [reasonNote, setReasonNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const [athletics, setAthletics] = useState(athleticsUrl ?? "");
  const [contact, setContact] = useState({ name: "", title: "", email: "", sourceUrl: "" });

  async function saveAthletics(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/crm/schools/${schoolId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ athleticsUrl: athletics.trim() || null }),
    });
    setBusy(false);
    if (res.ok) {
      setDone("Saved — looking for contacts now.");
      setOpen("none");
      router.refresh();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.detail ?? "Couldn't save that URL.");
    }
  }

  async function saveContact(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch("/api/crm/contacts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        schoolId,
        email: contact.email.trim(),
        name: contact.name.trim() || undefined,
        title: contact.title.trim() || undefined,
        sourceUrl: contact.sourceUrl.trim(),
      }),
    });
    setBusy(false);
    if (res.ok) {
      setDone("Contact added.");
      setOpen("none");
      setContact({ name: "", title: "", email: "", sourceUrl: "" });
      router.refresh();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.detail ?? "Couldn't add that contact.");
    }
  }

  async function setDisqualified(next: string | null) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/crm/schools/${schoolId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        disqualifiedReason: next,
        disqualifiedNote: next ? reasonNote.trim() || undefined : undefined,
      }),
    });
    setBusy(false);
    if (res.ok) {
      setOpen("none");
      setReasonNote("");
      router.refresh();
    } else {
      setError("Couldn't save that.");
    }
  }

  async function retry() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "retry_enrichment", schoolId }),
    });
    setBusy(false);
    if (res.ok) setDone("Queued another look.");
    else setError("Couldn't queue that.");
  }

  const input = "rounded-md border border-edge px-2 py-1 text-sm";
  const link = "text-xs text-primary-hi hover:underline disabled:opacity-50";

  if (disqualifiedReason) {
    return (
      <div className="space-y-1">
        <div className="text-xs text-muted">
          Ruled out — {DISQUALIFY_REASONS.find((r) => r.value === disqualifiedReason)?.label ??
            disqualifiedReason}
        </div>
        <button className={link} disabled={busy} onClick={() => setDisqualified(null)}>
          Put back in play
        </button>
        {error && <p className="text-xs text-danger">{error}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-3">
        {education && (
          <button
            className={link}
            disabled={busy}
            onClick={() => setOpen(open === "athletics" ? "none" : "athletics")}
          >
            {athleticsUrl ? "Change athletics site" : "Add athletics site"}
          </button>
        )}
        <button
          className={link}
          disabled={busy}
          onClick={() => setOpen(open === "contact" ? "none" : "contact")}
        >
          Add a contact
        </button>
        <button className={link} disabled={busy} onClick={retry}>
          Try again
        </button>
        <button
          className="text-xs text-muted hover:text-danger disabled:opacity-50"
          disabled={busy}
          onClick={() => setOpen(open === "disqualify" ? "none" : "disqualify")}
        >
          Not a prospect
        </button>
      </div>

      {open === "disqualify" && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            className={`${input} w-56`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            aria-label={`Reason for ruling out ${schoolName}`}
          >
            {reasons.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
          <input
            className={`${input} w-56`}
            placeholder="Note (optional)"
            value={reasonNote}
            onChange={(e) => setReasonNote(e.target.value)}
          />
          <button
            onClick={() => setDisqualified(reason)}
            disabled={busy}
            className="rounded-md border border-danger/50 px-3 py-1 text-xs font-semibold text-danger hover:bg-danger/10 disabled:opacity-50"
          >
            Rule out
          </button>
          <span className="w-full text-xs text-muted">
            Stops all research and outreach for this account. Reversible.
          </span>
        </div>
      )}

      {education && open === "athletics" && (
        <form onSubmit={saveAthletics} className="flex flex-wrap items-center gap-2">
          <input
            className={`${input} w-64`}
            placeholder="https://goeagles.com"
            value={athletics}
            onChange={(e) => setAthletics(e.target.value)}
            aria-label={`Athletics site for ${schoolName}`}
          />
          <button
            type="submit"
            disabled={busy}
            className="rounded-md bg-primary px-3 py-1 text-xs font-semibold text-white disabled:opacity-50"
          >
            Save
          </button>
          <span className="text-xs text-muted">
            The school&apos;s own athletics site — that is where the coaches are.
          </span>
        </form>
      )}

      {open === "contact" && (
        <form onSubmit={saveContact} className="flex flex-wrap items-end gap-2">
          <input
            className={`${input} w-36`}
            placeholder="Name"
            value={contact.name}
            onChange={(e) => setContact({ ...contact, name: e.target.value })}
          />
          <input
            className={`${input} w-40`}
            placeholder="Title"
            value={contact.title}
            onChange={(e) => setContact({ ...contact, title: e.target.value })}
          />
          <input
            className={`${input} w-52`}
            type="email"
            required
            placeholder={education ? "email@school.edu" : "name@business.com"}
            value={contact.email}
            onChange={(e) => setContact({ ...contact, email: e.target.value })}
          />
          <input
            className={`${input} w-56`}
            type="url"
            required
            placeholder="Page you found it on"
            value={contact.sourceUrl}
            onChange={(e) => setContact({ ...contact, sourceUrl: e.target.value })}
          />
          <button
            type="submit"
            disabled={busy}
            className="rounded-md bg-primary px-3 py-1 text-xs font-semibold text-white disabled:opacity-50"
          >
            Add
          </button>
          <span className="w-full text-xs text-muted">
            The page URL is required — every address in the system has to be traceable to somewhere
            you can open.
          </span>
        </form>
      )}

      {error && <p className="text-xs text-danger">{error}</p>}
      {done && <p className="text-xs text-teal">{done}</p>}
    </div>
  );
}
