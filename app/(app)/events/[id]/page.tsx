import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { raceEvents, eventNotes, users } from "@/db/schema";
import { RaceEventStatusSelect } from "../../_components/RaceEventStatusSelect";
import { EventNoteForm } from "../../_components/EventNoteForm";

export const dynamic = "force-dynamic";

const STATUS_COLORS: Record<string, string> = {
  prospect: "bg-raised text-ink/70",
  contacted: "bg-primary/15 text-primary-hi",
  quoted: "bg-amber/15 text-amber",
  booked: "bg-teal/25 text-teal",
  passed: "bg-danger/15 text-danger",
};

function formatDate(value: string | null): string {
  if (!value) return "—";
  return new Date(`${value}T12:00:00`).toLocaleDateString(undefined, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export default async function EventDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const { id } = await params;

  const [event] = await db
    .select()
    .from(raceEvents)
    .where(and(eq(raceEvents.id, id), eq(raceEvents.tenantId, auth.tenant.id)));
  if (!event) notFound();

  const noteRows = await db
    .select({
      id: eventNotes.id,
      body: eventNotes.body,
      createdAt: eventNotes.createdAt,
      author: users.email,
    })
    .from(eventNotes)
    .leftJoin(users, eq(eventNotes.userId, users.id))
    .where(eq(eventNotes.eventId, event.id))
    .orderBy(desc(eventNotes.createdAt));

  const facts: { label: string; value: string | null }[] = [
    { label: "Date", value: formatDate(event.eventDate) },
    { label: "Ends", value: event.endDate ? formatDate(event.endDate) : null },
    { label: "Venue", value: event.venue },
    { label: "Where", value: [event.city, event.state].filter(Boolean).join(", ") || null },
    { label: "Organizer", value: event.organizer },
    { label: "Contact", value: event.contactName },
    { label: "Contact email", value: event.contactEmail },
    { label: "Contact phone", value: event.contactPhone },
  ].filter((f) => f.value);

  return (
    <div className="max-w-4xl">
      <Link href="/events" className="text-sm text-muted hover:underline">
        ← Race events
      </Link>

      <div className="mt-2 mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{event.name}</h1>
          <div className="mt-1 text-sm text-muted">
            {formatDate(event.eventDate)}
            {event.venue ? ` · ${event.venue}` : ""}
            {event.url && (
              <>
                {" · "}
                <a
                  href={event.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="text-primary-hi hover:underline"
                >
                  event page ↗
                </a>
              </>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_COLORS[event.status] ?? ""}`}>
            {event.status}
          </span>
          <RaceEventStatusSelect eventId={event.id} status={event.status} />
        </div>
      </div>

      <h2 className="mb-2 text-lg font-medium">Details</h2>
      <div className="mb-6 grid gap-x-8 gap-y-2 rounded-xl border border-edge bg-surface p-4 text-sm sm:grid-cols-2">
        {facts.map((f) => (
          <div key={f.label} className="flex justify-between gap-4 border-b border-edge/40 pb-1">
            <span className="text-muted">{f.label}</span>
            <span className="text-right text-ink/90">{f.value}</span>
          </div>
        ))}
      </div>

      <h2 className="mb-2 text-lg font-medium">Research</h2>
      <div className="mb-6 rounded-xl border border-edge bg-surface p-4 text-sm">
        {event.notes ? (
          <p className="whitespace-pre-wrap text-ink/85">{event.notes}</p>
        ) : (
          <p className="text-muted/70">
            Nothing gathered automatically for this event yet.
          </p>
        )}
        {event.source !== "manual" && (
          <p className="mt-3 text-xs text-muted/80">
            Auto-suggested from <span className="text-ink/85">{event.source}</span>. Facts above came
            from that feed; anything you add below is yours.
          </p>
        )}
      </div>

      <h2 className="mb-2 text-lg font-medium">Notes</h2>
      <div className="mb-3 rounded-xl border border-edge bg-surface p-4">
        <EventNoteForm eventId={event.id} />
      </div>
      <div className="mb-6 space-y-2">
        {noteRows.map((n) => (
          <div key={n.id} className="rounded-xl border border-edge bg-surface px-4 py-3 text-sm">
            <p className="whitespace-pre-wrap text-ink/85">{n.body}</p>
            <p className="mt-1 text-xs text-muted/70">
              {n.author ?? "someone"} · {new Date(n.createdAt).toLocaleString()}
            </p>
          </div>
        ))}
        {noteRows.length === 0 && (
          <p className="px-1 text-sm text-muted/70">No notes yet.</p>
        )}
      </div>
    </div>
  );
}
