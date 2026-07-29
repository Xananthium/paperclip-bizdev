"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

interface CapturedSponsor {
  name: string;
  url: string | null;
  via: string;
}

interface Captured {
  name: string | null;
  eventDate: string | null;
  endDate: string | null;
  venue: string | null;
  city: string | null;
  state: string | null;
  organizer: string | null;
  url: string | null;
  contactEmail: string | null;
  sponsors: CapturedSponsor[];
  via: string;
  warnings: string[];
}

const VIA_LABEL: Record<string, string> = {
  jsonld: "read from the site's own event data",
  page: "read from the page",
  text: "read from the text you pasted",
};

export function RaceEventForm() {
  const router = useRouter();
  const [form, setForm] = useState({
    name: "",
    eventDate: "",
    endDate: "",
    venue: "",
    city: "",
    state: "",
    url: "",
    organizer: "",
    contactName: "",
    contactEmail: "",
    contactPhone: "",
    notes: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Capture: paste what you found, we read it, you correct it.
  const [source, setSource] = useState("");
  const [pasteMode, setPasteMode] = useState(false);
  const [reading, setReading] = useState(false);
  const [captured, setCaptured] = useState<Captured | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);

  async function capture() {
    const value = source.trim();
    if (!value) return;
    setReading(true);
    setCaptureError(null);
    setCaptured(null);
    const res = await fetch("/api/crm/events/capture", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(pasteMode ? { text: value } : { url: value }),
    });
    setReading(false);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setCaptureError(
        pasteMode ? "Couldn't read that text." : "That doesn't look like a full URL (https://…).",
      );
      return;
    }
    if (data.error) {
      setCaptureError(data.reason ?? "Couldn't read that.");
      return;
    }
    const c: Captured = data.captured;
    setCaptured(c);
    // Only fill blanks — never overwrite something already typed by hand.
    setForm((prev) => ({
      ...prev,
      name: prev.name || c.name || "",
      eventDate: prev.eventDate || c.eventDate || "",
      endDate: prev.endDate || c.endDate || "",
      venue: prev.venue || c.venue || "",
      city: prev.city || c.city || "",
      state: prev.state || (c.state ?? "").slice(0, 2),
      url: prev.url || c.url || (pasteMode ? "" : value),
      organizer: prev.organizer || c.organizer || "",
      contactEmail: prev.contactEmail || c.contactEmail || "",
      notes: [
        prev.notes,
        c.sponsors.length > 0
          ? `Sponsors found on ${pasteMode ? "the text pasted" : value}:\n` +
            c.sponsors.map((s) => `- ${s.name}${s.url ? ` — ${s.url}` : ""}`).join("\n")
          : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
    }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim() || !form.eventDate) return;
    setBusy(true);
    setError(null);

    const res = await fetch("/api/crm/events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: form.name.trim(),
        eventDate: form.eventDate,
        endDate: form.endDate || undefined,
        venue: form.venue.trim() || undefined,
        city: form.city.trim() || undefined,
        state: form.state.trim() || undefined,
        url: form.url.trim() || undefined,
        organizer: form.organizer.trim() || undefined,
        contactName: form.contactName.trim() || undefined,
        contactEmail: form.contactEmail.trim() || undefined,
        contactPhone: form.contactPhone.trim() || undefined,
        notes: form.notes.trim() || undefined,
      }),
    });
    if (res.ok) {
      // Sponsors are attached AFTER the event exists — they need its id, and
      // each one becomes a company account linked back to this event with
      // the page it was read from. Failing here must not lose the event,
      // which is already saved.
      const { event } = await res.json().catch(() => ({ event: null }));
      if (event?.id && captured && captured.sponsors.length > 0) {
        await fetch(`/api/crm/events/${event.id}/sponsors`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sponsors: captured.sponsors }),
        }).catch(() => null);
      }
    }
    setBusy(false);
    if (res.ok) {
      setForm({
        name: "",
        eventDate: "",
        endDate: "",
        venue: "",
        city: "",
        state: "",
        url: "",
        organizer: "",
        contactName: "",
        contactEmail: "",
        contactPhone: "",
        notes: "",
      });
      setCaptured(null);
      setSource("");
      router.refresh();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(
        data.error === "duplicate_event"
          ? "That event (same name and date) is already tracked."
          : "Couldn't add the event — check the fields (URL needs https://, email must be valid).",
      );
    }
  }

  const input = "rounded-md border border-edge px-3 py-2 text-sm";
  const label = "flex flex-col gap-1 text-xs text-muted";

  return (
    <form
      onSubmit={submit}
      className="glow-primary mb-6 flex flex-col gap-3 rounded-xl border border-edge bg-surface p-4"
    >
      {/* Capture bar. Events are found live — on a track's calendar, in a
          post, on a flyer — so the front door takes a link or the text and
          fills the form in. Everything below stays editable; this only ever
          fills fields that are still blank. */}
      <div className="rounded-lg border border-dashed border-edge bg-raised/30 p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted">
            Found an event? Paste it here
          </span>
          <button
            type="button"
            onClick={() => {
              setPasteMode(!pasteMode);
              setCaptureError(null);
            }}
            className="text-xs text-primary-hi hover:underline"
          >
            {pasteMode ? "use a link instead" : "no link? paste the text"}
          </button>
        </div>
        <div className="flex flex-col gap-2 md:flex-row md:items-start">
          {pasteMode ? (
            <textarea
              className="min-h-[80px] flex-1 rounded-md border border-edge px-3 py-2 text-sm"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder="Paste the post, email or flyer text…"
            />
          ) : (
            <input
              className="flex-1 rounded-md border border-edge px-3 py-2 text-sm"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder="https://…  the event or schedule page"
            />
          )}
          <button
            type="button"
            onClick={capture}
            disabled={reading || !source.trim()}
            className="rounded-md border border-primary px-4 py-2 text-sm font-semibold text-primary-hi hover:bg-primary/10 disabled:opacity-50"
          >
            {reading ? "Reading…" : "Read it"}
          </button>
        </div>
        {captureError && <p className="mt-2 text-sm text-danger">{captureError}</p>}
        {captured && (
          <div className="mt-3 space-y-2 text-sm">
            <p className="text-muted">
              Filled in from what we could read — {VIA_LABEL[captured.via] ?? "read from the source"}.
              Check it before adding.
            </p>
            {captured.sponsors.length > 0 && (
              <div>
                <span className="text-xs uppercase tracking-wide text-muted">
                  Sponsors found ({captured.sponsors.length})
                </span>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {captured.sponsors.map((s) => (
                    <span
                      key={s.name}
                      title={s.url ?? "no link on the page"}
                      className="rounded-full bg-magenta/15 px-2.5 py-0.5 text-xs text-magenta"
                    >
                      {s.name}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {captured.warnings.map((w) => (
              <p key={w} className="text-xs text-amber">
                {w}
              </p>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-end">
        <label className={label}>
          Event name
          <input
            className={`${input} w-full md:w-64`}
            required
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="Gateway Kart Nationals"
          />
        </label>
        <label className={label}>
          Date
          <input
            className={`${input} w-full md:w-auto`}
            type="date"
            required
            value={form.eventDate}
            onChange={(e) => setForm({ ...form, eventDate: e.target.value })}
          />
        </label>
        <label className={label}>
          End date (multi-day)
          <input
            className={`${input} w-full md:w-auto`}
            type="date"
            value={form.endDate}
            onChange={(e) => setForm({ ...form, endDate: e.target.value })}
          />
        </label>
        <label className={label}>
          Venue
          <input
            className={`${input} w-full md:w-56`}
            value={form.venue}
            onChange={(e) => setForm({ ...form, venue: e.target.value })}
            placeholder="World Wide Technology Raceway"
          />
        </label>
        <label className={label}>
          City
          <input
            className={`${input} w-full md:w-36`}
            value={form.city}
            onChange={(e) => setForm({ ...form, city: e.target.value })}
          />
        </label>
        <label className={label}>
          State
          <input
            className={`${input} w-full md:w-20`}
            value={form.state}
            onChange={(e) => setForm({ ...form, state: e.target.value })}
            placeholder="IL"
            maxLength={2}
          />
        </label>
      </div>
      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-end">
        <label className={label}>
          Organizer
          <input
            className={`${input} w-full md:w-56`}
            value={form.organizer}
            onChange={(e) => setForm({ ...form, organizer: e.target.value })}
          />
        </label>
        <label className={label}>
          Contact name
          <input
            className={`${input} w-full md:w-44`}
            value={form.contactName}
            onChange={(e) => setForm({ ...form, contactName: e.target.value })}
          />
        </label>
        <label className={label}>
          Contact email
          <input
            className={`${input} w-full md:w-56`}
            type="email"
            value={form.contactEmail}
            onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
          />
        </label>
        <label className={label}>
          Contact phone
          <input
            className={`${input} w-full md:w-40`}
            value={form.contactPhone}
            onChange={(e) => setForm({ ...form, contactPhone: e.target.value })}
          />
        </label>
        <label className={label}>
          Event URL
          <input
            className={`${input} w-full md:w-64`}
            type="url"
            value={form.url}
            onChange={(e) => setForm({ ...form, url: e.target.value })}
            placeholder="https://…"
          />
        </label>
        <label className={label}>
          Notes
          {/* The form has always SUBMITTED notes but never had an input for
              them, so the field could only ever be empty. */}
          <textarea
            className={`${input} min-h-[64px] w-full md:w-96`}
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
            placeholder="Sponsors, who to ask for, anything you already know…"
          />
        </label>
        <button
          type="submit"
          disabled={busy || !form.name.trim() || !form.eventDate}
          className="w-full rounded-md bg-primary px-5 py-2 text-sm font-semibold text-white hover:bg-primary-hi disabled:opacity-50 md:w-auto"
        >
          {busy ? "Adding…" : "Add event"}
        </button>
      </div>
      {error && <span className="text-sm text-danger">{error}</span>}
    </form>
  );
}
