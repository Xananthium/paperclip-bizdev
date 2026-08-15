import Link from "next/link";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { getAccountVocab } from "@/packs/vocab";
import { db } from "@/db/client";
import { raceEvents } from "@/db/schema";
import { daysOut, partitionRaceEvents } from "@/events/split";
import { RaceEventForm } from "../_components/RaceEventForm";
import { RaceEventStatusSelect } from "../_components/RaceEventStatusSelect";

export const dynamic = "force-dynamic";

const STATUS_COLORS: Record<string, string> = {
  prospect: "bg-raised text-ink/70",
  contacted: "bg-primary/15 text-primary-hi",
  quoted: "bg-amber/15 text-amber",
  booked: "bg-teal/35 text-teal",
  passed: "bg-danger/15 text-danger",
};

function whenLabel(days: number): string {
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  return `in ${days} days`;
}

function EventRows({
  rows,
  today,
  past,
}: {
  rows: {
    id: string;
    name: string;
    eventDate: string;
    endDate: string | null;
    venue: string | null;
    city: string | null;
    state: string | null;
    url: string | null;
    organizer: string | null;
    contactName: string | null;
    contactEmail: string | null;
    status: string;
    source: string;
  }[];
  today: Date;
  past?: boolean;
}) {
  return (
    <>
      {rows.map((row) => {
        const days = daysOut(row.eventDate, today);
        const place = [row.venue, row.city, row.state].filter(Boolean).join(", ");
        return (
          <tr key={row.id} className="border-t border-edge/60 hover:bg-raised">
            <td className="px-4 py-2">
              <Link
                href={`/events/${row.id}`}
                className="font-medium text-primary-hi hover:underline"
              >
                {row.name}
              </Link>
              {row.url && (
                <a
                  href={row.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-2 text-xs text-muted hover:underline"
                >
                  site ↗
                </a>
              )}
              {row.source !== "manual" && (
                <span
                  className="ml-2 rounded-full bg-magenta/15 px-2 py-0.5 text-xs text-magenta"
                  title={`Auto-suggested from ${row.source} — details in notes`}
                >
                  suggested
                </span>
              )}
            </td>
            <td className="px-4 py-2 whitespace-nowrap">
              {row.eventDate}
              {row.endDate && <span className="text-muted"> → {row.endDate}</span>}
              {!past && (
                <span className="ml-2 rounded-full bg-primary/15 px-2 py-0.5 text-xs text-primary-hi">
                  {whenLabel(days)}
                </span>
              )}
            </td>
            <td className="px-4 py-2">{place || "—"}</td>
            <td className="px-4 py-2">{row.organizer ?? "—"}</td>
            <td className="px-4 py-2">
              {row.contactName || row.contactEmail ? (
                <div>
                  {row.contactName}
                  {row.contactEmail && (
                    <div className="text-xs text-muted">{row.contactEmail}</div>
                  )}
                </div>
              ) : (
                "—"
              )}
            </td>
            <td className="px-4 py-2">
              <div className="flex items-center gap-2">
                <span
                  className={`rounded-full px-2 py-0.5 text-xs ${STATUS_COLORS[row.status] ?? ""}`}
                >
                  {row.status}
                </span>
                <RaceEventStatusSelect eventId={row.id} status={row.status} />
              </div>
            </td>
          </tr>
        );
      })}
    </>
  );
}

export default async function RaceEventsPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const vocab = await getAccountVocab();
  if (!vocab.education) redirect("/dashboard");

  const rows = await db
    .select()
    .from(raceEvents)
    .where(eq(raceEvents.tenantId, auth.tenant.id))
    .limit(500);

  const today = new Date();
  const { upcoming, past } = partitionRaceEvents(rows, today);

  const table = (body: React.ReactNode) => (
    <div className="overflow-hidden rounded-xl border border-edge bg-surface">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="bg-raised/40 text-left text-muted">
            <tr>
              <th className="px-4 py-2">Event</th>
              <th className="px-4 py-2">Date</th>
              <th className="px-4 py-2">Where</th>
              <th className="px-4 py-2">Organizer</th>
              <th className="px-4 py-2">Contact</th>
              <th className="px-4 py-2">Status</th>
            </tr>
          </thead>
          <tbody>{body}</tbody>
        </table>
      </div>
    </div>
  );

  return (
    <div>
      <h1 className="mb-2 text-2xl font-semibold">Race events</h1>
      <p className="mb-6 text-sm text-muted">
        Racing events that might want the simulator on site — track the organizer from first
        contact through booked.
      </p>

      <RaceEventForm />

      <h2 className="mb-3 text-lg font-medium">Upcoming</h2>
      {table(
        upcoming.length > 0 ? (
          <EventRows rows={upcoming} today={today} />
        ) : (
          <tr>
            <td colSpan={6} className="px-4 py-8 text-center text-muted/70">
              No events tracked yet — add a race, kart night, or car show above and work it from
              prospect to booked.
            </td>
          </tr>
        ),
      )}

      {past.length > 0 && (
        <>
          <h2 className="mb-3 mt-8 text-lg font-medium">Past</h2>
          {table(<EventRows rows={past} today={today} past />)}
        </>
      )}
    </div>
  );
}
