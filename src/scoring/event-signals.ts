/** Derive an ACT_EVENT_OR_SPONSOR_ANNOUNCEMENT demand hit from an
 * account's live event_sponsors ⋈ race_events rows. Pure — no DB imports;
 * scoreSchool (the DB shell in engine.ts) runs the join and passes rows in.
 *
 * Deliberately derived, never materialized as a `signals` row: the hit is
 * recomputed from the live join on every rescore, so unlinking a sponsor or
 * editing an event date self-heals with zero lifecycle code, and no schema
 * change is needed. Trade-off: the hit appears in the score breakdown (label
 * + points + evidence id) but not in signals-table readers like the lead
 * page's signal list or getDetectedSignals draft context.
 *
 * The `import type` below is erased at compile time, so engine.ts's runtime
 * import of this module does not create a require cycle. */
import { isUpcoming } from "@/events/split";
import type { DemandSignalHit } from "./engine";

/** Synthetic signal key — never exists in signal_defs. Maps to
 * ACT_EVENT_OR_SPONSOR_ANNOUNCEMENT in SIGNAL_KEY_TO_CODE. */
export const EVENT_SIGNAL_KEY = "event_sponsorship";

export interface SponsorEventRow {
  sponsorLinkId: string; // event_sponsors.id — becomes the evidence id
  eventId: string;
  eventName: string;
  eventDate: string; // "YYYY-MM-DD" (drizzle date column)
  endDate: string | null;
  eventUrl: string | null;
  tier: string | null;
  linkedAt: Date; // event_sponsors.createdAt
}

/** Last day of the event ("YYYY-MM-DD") — decay anchors here, consistent
 * with isUpcoming keeping multi-day events "upcoming" through endDate. */
function lastDay(row: SponsorEventRow): string {
  return row.endDate ?? row.eventDate;
}

/** One best hit per account, or null when the account sponsors nothing.
 * One hit (not one per event) because the engine dedupes per signalKey by
 * freshest detectedAt — feeding it several event hits would let a
 * recently-linked past event shadow a live upcoming one. Selection:
 * upcoming events soonest-first, else the most-recently-ended past event. */
export function buildEventDemandHit(rows: SponsorEventRow[], now: Date): DemandSignalHit | null {
  if (rows.length === 0) return null;

  const upcoming = rows
    .filter((r) => isUpcoming({ eventDate: r.eventDate, endDate: r.endDate }, now))
    .sort((a, b) => a.eventDate.localeCompare(b.eventDate));
  const past = rows
    .filter((r) => !isUpcoming({ eventDate: r.eventDate, endDate: r.endDate }, now))
    .sort((a, b) => lastDay(b).localeCompare(lastDay(a)));
  const best = upcoming[0] ?? past[0];

  return {
    id: best.sponsorLinkId,
    signalKey: EVENT_SIGNAL_KEY,
    label: `Event sponsor: ${best.eventName}`,
    matchedText:
      `Sponsor of ${best.eventName} on ${best.eventDate}` + (best.tier ? ` (tier: ${best.tier})` : ""),
    // Always truthy — the internal event page is real, clickable provenance.
    sourceUrl: best.eventUrl ?? `/events/${best.eventId}`,
    detectedAt: best.linkedAt,
    eventDate: new Date(`${lastDay(best)}T00:00:00Z`),
  };
}
