"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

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
