/** Race-event suggestions from the collegiate league schedules.
 *
 * The CIL/XtremeScoring API publishes each league season's event schedule
 * (dated races with tracks). These are ONLINE league races — attention
 * moments for outreach around collegiate sim racing, not physical venues —
 * and every suggested row says so in its notes. Suggestions land in the
 * race_events tracker as ordinary `prospect` rows with `source` set to the
 * feed slug; the (tenant, name, date) unique index makes re-sweeps no-ops.
 *
 * Honesty contract mirrors feeds.ts: a league between seasons (all events
 * in the past) is `empty-expected`, a reshaped payload is `broken` and
 * says exactly what changed. `parseCilEvents` is pure — see
 * test/race-event-feeds.test.ts. */
import { db } from "@/db/client";
import { raceEvents } from "@/db/schema";
import {
  CIL_LEAGUES,
  cilEventsUrl,
  fetchFeed,
  type CilLeague,
  type FeedHealth,
} from "./feeds";

/** Broadcast/wall-clock zone used to turn an event instant into a calendar
 * date. League races broadcast in US Eastern evenings; the UTC date is
 * often the NEXT day, which would put every suggestion a day late. */
const EVENT_DATE_ZONE = "America/New_York";

export interface RaceEventCandidate {
  name: string;
  /** YYYY-MM-DD in EVENT_DATE_ZONE. */
  eventDate: string;
  venue: string | null;
  city: string | null;
  state: string | null;
  url: string | null;
  organizer: string;
  notes: string;
  source: string;
}

export interface EventFeedResult {
  source: string;
  health: FeedHealth;
  candidates: RaceEventCandidate[];
  /** Total events in the payload, past and future. */
  eventsSeen: number;
  fromCache: boolean;
  message?: string;
}

interface CilEventPayload {
  Events?: {
    EventName?: string;
    BroadcastText?: string;
    Description?: string;
    EventDate?: string;
    BroadcastLink?: string;
    Sponsor?: string;
    Track?: { Name?: string; Location?: string; SiteUrl?: string } | null;
  }[] | null;
}

/** Calendar date of an instant in a zone, as YYYY-MM-DD (en-CA formats so). */
function zoneDateString(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

/** "Concord, North Carolina, USA" → { city: "Concord", state: "North Carolina" }.
 * Anything that doesn't split cleanly keeps the whole string as city. */
function splitLocation(location: string | undefined): { city: string | null; state: string | null } {
  if (!location) return { city: null, state: null };
  const parts = location.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) return { city: parts[0], state: parts[1].slice(0, 40) };
  return { city: parts[0] ?? null, state: null };
}

/** Pure: payload -> upcoming-event candidates for one league. */
export function parseCilEvents(
  payload: unknown,
  league: CilLeague,
  now: Date,
): { candidates: RaceEventCandidate[]; eventsSeen: number; malformed: number } {
  const source = `cil:${league.label}`;
  const events = (payload as CilEventPayload)?.Events;
  if (!Array.isArray(events)) return { candidates: [], eventsSeen: 0, malformed: 0 };

  const candidates: RaceEventCandidate[] = [];
  let malformed = 0;
  for (const event of events) {
    const instant = event.EventDate ? new Date(event.EventDate) : null;
    if (!instant || Number.isNaN(instant.getTime())) {
      malformed++;
      continue;
    }
    if (instant.getTime() <= now.getTime()) continue;

    const title = event.EventName?.trim() || event.BroadcastText?.trim();
    if (!title) {
      malformed++;
      continue;
    }
    const track = event.Track ?? undefined;
    const { city, state } = splitLocation(track?.Location);
    const sponsor = event.Sponsor?.trim();
    candidates.push({
      name: `CIL ${league.label}: ${title}`.slice(0, 200),
      eventDate: zoneDateString(instant, EVENT_DATE_ZONE),
      venue: track?.Name ? `${track.Name} (online)` : null,
      city,
      state,
      url: event.BroadcastLink?.trim() || track?.SiteUrl?.trim() || null,
      organizer: "Collegiate iRacing League",
      notes:
        `Auto-suggested from the ${league.label} season schedule. This is an ONLINE ` +
        `league race (broadcast), not a physical event — useful as an outreach/watch-party ` +
        `moment for competing schools.` +
        (sponsor ? ` Sponsor: ${sponsor}.` : ""),
      source,
    });
  }
  return { candidates, eventsSeen: events.length, malformed };
}

export async function readCilLeagueEvents(
  league: CilLeague,
  now: Date = new Date(),
): Promise<EventFeedResult> {
  const source = `cil:${league.label}`;
  const raw = await fetchFeed(`cil-events-${league.code}`, cilEventsUrl(league.code), {}, "json");

  if (!raw.body) {
    return {
      source,
      health: "broken",
      candidates: [],
      eventsSeen: 0,
      fromCache: false,
      message: `${league.label} events endpoint unreachable and no cached copy: ${raw.error}`,
    };
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw.body);
  } catch {
    return {
      source,
      health: "broken",
      candidates: [],
      eventsSeen: 0,
      fromCache: raw.fromCache,
      message: `${league.label} events: response was not JSON (${raw.body.slice(0, 120)})`,
    };
  }

  // The proxy leaks {"error":...} with HTTP 200 for a bad upstream; treat a
  // missing Events array as a shape violation, not a quiet zero — EXCEPT
  // for a league already known to be legitimately dark.
  const hasEventsArray = Array.isArray((payload as CilEventPayload)?.Events);
  if (!hasEventsArray) {
    return {
      source,
      health: league.expectedEmpty ? "empty-expected" : "broken",
      candidates: [],
      eventsSeen: 0,
      fromCache: raw.fromCache,
      message: league.expectedEmpty
        ? `${league.label}: no events payload — expected, the league is between seasons`
        : `${league.label} events: payload has no Events array — endpoint contract changed`,
    };
  }

  const { candidates, eventsSeen, malformed } = parseCilEvents(payload, league, now);

  if (candidates.length === 0) {
    return {
      source,
      health: "empty-expected",
      candidates,
      eventsSeen,
      fromCache: raw.fromCache,
      message:
        eventsSeen === 0
          ? `${league.label}: schedule is empty — between seasons`
          : `${league.label}: all ${eventsSeen} scheduled events are in the past — season ` +
            `complete; suggestions resume when the next season is published`,
    };
  }

  return {
    source,
    health: raw.fromCache ? "degraded" : "ok",
    candidates,
    eventsSeen,
    fromCache: raw.fromCache,
    message: raw.fromCache
      ? `${league.label} events served from cache — live fetch failed: ${raw.error}` +
        (malformed ? `; ${malformed} malformed event(s) skipped` : "")
      : malformed
        ? `${league.label}: ${malformed} malformed event(s) skipped`
        : undefined,
  };
}

export interface RaceEventSuggestionSweep {
  /** New rows inserted this run. */
  suggested: number;
  /** Upcoming candidates seen across all leagues (including already-known). */
  upcoming: number;
  results: EventFeedResult[];
}

/** Read every league schedule and upsert upcoming events as suggestions.
 * Existing rows (same tenant/name/date) are left untouched — a re-sweep
 * never resets a status JC has already worked. */
export async function suggestRaceEventsFromFeeds(
  tenantId: string,
  now: Date = new Date(),
): Promise<RaceEventSuggestionSweep> {
  const results: EventFeedResult[] = [];
  let suggested = 0;
  let upcoming = 0;

  for (const league of CIL_LEAGUES) {
    const result = await readCilLeagueEvents(league, now);
    results.push(result);
    upcoming += result.candidates.length;

    for (const candidate of result.candidates) {
      const inserted = await db
        .insert(raceEvents)
        .values({
          tenantId,
          name: candidate.name,
          eventDate: candidate.eventDate,
          venue: candidate.venue,
          city: candidate.city,
          state: candidate.state,
          url: candidate.url,
          organizer: candidate.organizer,
          notes: candidate.notes,
          source: candidate.source,
        })
        .onConflictDoNothing()
        .returning({ id: raceEvents.id });
      suggested += inserted.length;
    }
  }

  return { suggested, upcoming, results };
}
