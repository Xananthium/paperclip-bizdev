"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** "Research sponsors" for an event that already exists.
 *
 * Re-reads the event's page (or a sponsor page pasted here — the sponsor
 * wall often lives at /partners rather than on the event listing) and
 * attaches what it finds. Safe to run repeatedly: a company already on file
 * is matched, not duplicated, and only NEW accounts are queued for
 * crawling. */
export function EventSponsorResearch({
  eventId,
  eventUrl,
}: {
  eventId: string;
  eventUrl: string | null;
}) {
  const router = useRouter();
  const [url, setUrl] = useState(eventUrl ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function research() {
    const target = url.trim();
    if (!target) return;
    setBusy(true);
    setError(null);
    setMessage(null);

    const read = await fetch("/api/crm/events/capture", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: target }),
    });
    const data = await read.json().catch(() => ({}));
    if (!read.ok || data.error) {
      setBusy(false);
      setError(data.reason ?? "Couldn't read that page.");
      return;
    }

    const sponsors = data.captured?.sponsors ?? [];
    if (sponsors.length === 0) {
      setBusy(false);
      setMessage("No sponsors listed on that page. Try the event's sponsors or partners page.");
      return;
    }

    const attach = await fetch(`/api/crm/events/${eventId}/sponsors`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sponsors }),
    });
    const result = await attach.json().catch(() => ({}));
    setBusy(false);
    if (!attach.ok) {
      setError("Read the page, but couldn't save the sponsors.");
      return;
    }

    const parts = [`${result.attached} sponsor(s) attached`];
    if (result.created) parts.push(`${result.created} new account(s)`);
    if (result.queued) parts.push(`${result.queued} queued for research`);
    if (result.withoutSite?.length) {
      // Said out loud rather than left to be noticed: these cannot be
      // researched, because the page gave a name and no link.
      parts.push(`no site found for ${result.withoutSite.join(", ")} — name only`);
    }
    setMessage(`${parts.join(" · ")}.`);
    router.refresh();
  }

  return (
    <div className="rounded-lg border border-dashed border-edge bg-raised/30 p-3">
      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
        Find this event&apos;s sponsors
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          className="flex-1 rounded-md border border-edge px-3 py-2 text-sm"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://…  the event, sponsors or partners page"
        />
        <button
          type="button"
          onClick={research}
          disabled={busy || !url.trim()}
          className="rounded-md border border-primary px-4 py-2 text-sm font-semibold text-primary-hi hover:bg-primary/10 disabled:opacity-50"
        >
          {busy ? "Reading…" : "Research sponsors"}
        </button>
      </div>
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}
      {message && <p className="mt-2 text-sm text-muted">{message}</p>}
    </div>
  );
}
