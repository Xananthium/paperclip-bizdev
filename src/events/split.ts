/** Pure race-event list helpers. No DB imports — see test/race-events.test.ts. */

export interface RaceEventLike {
  eventDate: string; // "YYYY-MM-DD" (drizzle date column)
  endDate?: string | null;
}

const MS_PER_DAY = 1000 * 60 * 60 * 24;

/** Midnight UTC for a "YYYY-MM-DD" date-column string. */
function dateOnlyUtc(d: string): number {
  return Date.parse(`${d}T00:00:00Z`);
}

/** Calendar days from `today` until the event (0 = today, negative = past).
 * `today` is truncated to its UTC date so partial days never skew counts. */
export function daysOut(eventDate: string, today: Date): number {
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Math.round((dateOnlyUtc(eventDate) - todayUtc) / MS_PER_DAY);
}

/** An event stays "upcoming" through its last day (endDate for multi-day
 * events), so a live multi-day event doesn't drop into the past list on
 * day two. */
export function isUpcoming(event: RaceEventLike, today: Date): boolean {
  return daysOut(event.endDate ?? event.eventDate, today) >= 0;
}

/** Upcoming soonest-first (the ones JC must work now), past most-recent-first. */
export function partitionRaceEvents<T extends RaceEventLike>(
  rows: T[],
  today: Date,
): { upcoming: T[]; past: T[] } {
  const upcoming: T[] = [];
  const past: T[] = [];
  for (const row of rows) (isUpcoming(row, today) ? upcoming : past).push(row);
  upcoming.sort((a, b) => dateOnlyUtc(a.eventDate) - dateOnlyUtc(b.eventDate));
  past.sort((a, b) => dateOnlyUtc(b.eventDate) - dateOnlyUtc(a.eventDate));
  return { upcoming, past };
}
