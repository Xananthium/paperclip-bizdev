"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** Notes on an event — what was said on the call, who the organiser put you
 * on to, what the sponsor wants. Mirrors NoteForm, which is lead-scoped and
 * cannot reach an event. */
export function EventNoteForm({ eventId }: { eventId: string }) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/crm/events/${eventId}/notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: body.trim() }),
    });
    setBusy(false);
    if (res.ok) {
      setBody("");
      router.refresh();
    } else {
      setError("Couldn't save that note.");
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap items-start gap-2">
      <textarea
        className="min-h-[70px] flex-1 rounded-md border border-edge px-3 py-2 text-sm"
        placeholder="What did you learn about this event?"
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <button
        type="submit"
        disabled={busy || !body.trim()}
        className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-hi disabled:opacity-50"
      >
        {busy ? "Saving…" : "Add note"}
      </button>
      {error && <span className="w-full text-sm text-danger">{error}</span>}
    </form>
  );
}
