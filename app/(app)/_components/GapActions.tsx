"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** The two things a person can do about an account with no contact:
 * point us at the athletics site, or type in a contact they found
 * themselves. Both are deliberately small — this is a worklist, not a
 * data-entry system. */
export function GapActions({
  schoolId,
  schoolName,
  athleticsUrl,
}: {
  schoolId: string;
  schoolName: string;
  athleticsUrl: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<"none" | "athletics" | "contact">("none");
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

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-3">
        <button
          className={link}
          disabled={busy}
          onClick={() => setOpen(open === "athletics" ? "none" : "athletics")}
        >
          {athleticsUrl ? "Change athletics site" : "Add athletics site"}
        </button>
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
      </div>

      {open === "athletics" && (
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
            placeholder="email@school.edu"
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
