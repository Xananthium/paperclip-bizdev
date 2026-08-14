/** Period math for Insights — pure, Intl-only (no date library).
 *
 * The rule that keeps timezone handling correct AND queries fast: range
 * ENDPOINTS are computed here in TS (local wall-clock midnight → UTC
 * instants, so timestamptz range predicates stay sargable), while BUCKETING
 * happens in SQL with `date_trunc(grain, ts AT TIME ZONE tz)`. DST is
 * handled correctly because boundaries are derived per-day in the zone,
 * never by adding fixed hour counts. */

export interface ResolvedPeriod {
  /** Inclusive UTC start instant. */
  startUtc: Date;
  /** Exclusive UTC end instant. */
  endUtc: Date;
  /** Local calendar labels (inclusive) for the envelope. */
  startDate: string;
  endDate: string;
}

export type RelativePeriod =
  | "last_7d"
  | "last_14d"
  | "last_30d"
  | "last_90d"
  | "last_full_week"
  | "last_full_month"
  | "mtd"
  | "qtd"
  | "ytd";

export const RELATIVE_PERIODS: readonly RelativePeriod[] = [
  "last_7d",
  "last_14d",
  "last_30d",
  "last_90d",
  "last_full_week",
  "last_full_month",
  "mtd",
  "qtd",
  "ytd",
];

/** Milliseconds a zone is ahead of UTC at a given instant. */
function zoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asIfUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    // Some ICU builds render midnight as hour 24 under hour12:false.
    get("hour") % 24,
    get("minute"),
    get("second"),
  );
  return asIfUtc - instant.getTime();
}

/** Local calendar date in a zone, as YYYY-MM-DD. */
export function localDateString(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

/** Wall-clock local midnight of y-m-d in `timeZone` → the UTC instant it
 * names. Day overflow (d+1 past month end, month 13) is normalized by
 * Date.UTC. Offset re-read at the first guess corrects DST crossings. */
export function localMidnightUtc(
  year: number,
  month: number,
  day: number,
  timeZone: string,
): Date {
  const wall = Date.UTC(year, month - 1, day, 0);
  const first = wall - zoneOffsetMs(new Date(wall), timeZone);
  return new Date(wall - zoneOffsetMs(new Date(first), timeZone));
}

function ymd(dateStr: string): [number, number, number] {
  const [y, m, d] = dateStr.split("-").map(Number);
  return [y, m, d];
}

/** ISO YYYY-MM-DD for a (possibly overflowing) y/m/d triple. */
function normalizeYmd(year: number, month: number, day: number): string {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.toISOString().slice(0, 10);
}

/** Validated IANA timezone, falling back to the given default. */
export function resolveTimeZone(setting: string | undefined | null, fallback = "America/New_York"): string {
  if (!setting) return fallback;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: setting });
    return setting;
  } catch {
    return fallback;
  }
}

/** [start inclusive, end exclusive) UTC instants covering the LOCAL dates
 * startDate..endDate inclusive. */
export function localDateRangeUtc(
  startDate: string,
  endDate: string,
  timeZone: string,
): ResolvedPeriod {
  const [sy, sm, sd] = ymd(startDate);
  const [ey, em, ed] = ymd(endDate);
  return {
    startUtc: localMidnightUtc(sy, sm, sd, timeZone),
    endUtc: localMidnightUtc(ey, em, ed + 1, timeZone),
    startDate,
    endDate,
  };
}

/** ISO day-of-week 1 (Mon) … 7 (Sun) of a local date. */
function isoWeekday(dateStr: string): number {
  const [y, m, d] = ymd(dateStr);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun
  return dow === 0 ? 7 : dow;
}

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = ymd(dateStr);
  return normalizeYmd(y, m, d + days);
}

/** Resolve a relative period to local calendar dates, anchored at `now`.
 * "last_7d" = the 7 full local days ending YESTERDAY plus today so far?
 * No — we keep it simple and honest: last_Nd = today and the N-1 days
 * before it (a rolling window that includes the partial today, which the
 * UI labels). last_full_week = the most recent complete Mon–Sun week;
 * last_full_month = the most recent complete calendar month. */
export function resolveRelativePeriod(
  period: RelativePeriod,
  timeZone: string,
  now: Date = new Date(),
): ResolvedPeriod {
  const today = localDateString(now, timeZone);
  const [ty, tm] = ymd(today);

  switch (period) {
    case "last_7d":
      return localDateRangeUtc(addDays(today, -6), today, timeZone);
    case "last_14d":
      return localDateRangeUtc(addDays(today, -13), today, timeZone);
    case "last_30d":
      return localDateRangeUtc(addDays(today, -29), today, timeZone);
    case "last_90d":
      return localDateRangeUtc(addDays(today, -89), today, timeZone);
    case "last_full_week": {
      // Most recent complete Mon..Sun strictly before today's week.
      const thisMonday = addDays(today, -(isoWeekday(today) - 1));
      const lastMonday = addDays(thisMonday, -7);
      return localDateRangeUtc(lastMonday, addDays(lastMonday, 6), timeZone);
    }
    case "last_full_month": {
      const firstOfThis = normalizeYmd(ty, tm, 1);
      const lastOfPrev = addDays(firstOfThis, -1);
      const [py, pm] = ymd(lastOfPrev);
      return localDateRangeUtc(normalizeYmd(py, pm, 1), lastOfPrev, timeZone);
    }
    case "mtd":
      return localDateRangeUtc(normalizeYmd(ty, tm, 1), today, timeZone);
    case "qtd": {
      const qStartMonth = tm - ((tm - 1) % 3);
      return localDateRangeUtc(normalizeYmd(ty, qStartMonth, 1), today, timeZone);
    }
    case "ytd":
      return localDateRangeUtc(normalizeYmd(ty, 1, 1), today, timeZone);
  }
}

export interface ScheduleLike {
  cadence: "daily" | "weekly" | "monthly";
  hourLocal: number;
  /** ISO weekday 1(Mon)–7(Sun); weekly only. */
  weekday: number | null;
  /** 1–28; monthly only. */
  dayOfMonth: number | null;
}

/** Next delivery instant strictly after `after`, at the schedule's local
 * wall-clock hour. Iterates day by day (≤ 62 steps for monthly), which
 * keeps the DST handling identical to every other local-time computation
 * here. */
export function nextScheduleRun(schedule: ScheduleLike, timeZone: string, after: Date): Date {
  const hourMs = schedule.hourLocal * 3_600_000;
  for (let i = 0; i <= 62; i++) {
    const probe = new Date(after.getTime() + i * 86_400_000);
    const dateStr = localDateString(probe, timeZone);
    const [y, m, d] = ymd(dateStr);
    if (schedule.cadence === "weekly") {
      const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      const iso = dow === 0 ? 7 : dow;
      if (iso !== (schedule.weekday ?? 1)) continue;
    }
    if (schedule.cadence === "monthly" && d !== (schedule.dayOfMonth ?? 1)) continue;
    const instant = new Date(localMidnightUtc(y, m, d, timeZone).getTime() + hourMs);
    if (instant.getTime() > after.getTime()) return instant;
  }
  // Unreachable for valid inputs; fail safe one day out.
  return new Date(after.getTime() + 86_400_000);
}

/** The comparison window for a resolved period.
 * previous_period: same local-date length immediately preceding.
 * previous_year: same local dates one year earlier (Feb-29 clamped). */
export function shiftPeriod(
  period: ResolvedPeriod,
  mode: "previous_period" | "previous_year",
  timeZone: string,
): ResolvedPeriod {
  if (mode === "previous_period") {
    const lengthDays =
      Math.round(
        (Date.UTC(...(ymd(period.endDate).map((v, i) => (i === 1 ? v - 1 : v)) as [number, number, number])) -
          Date.UTC(...(ymd(period.startDate).map((v, i) => (i === 1 ? v - 1 : v)) as [number, number, number]))) /
          86_400_000,
      ) + 1;
    const prevEnd = addDays(period.startDate, -1);
    const prevStart = addDays(prevEnd, -(lengthDays - 1));
    return localDateRangeUtc(prevStart, prevEnd, timeZone);
  }
  const clampYear = (dateStr: string): string => {
    const [y, m, d] = ymd(dateStr);
    // Clamp Feb 29 → Feb 28 in non-leap targets rather than rolling to Mar 1.
    if (m === 2 && d === 29) return normalizeYmd(y - 1, 2, 28);
    return normalizeYmd(y - 1, m, d);
  };
  return localDateRangeUtc(clampYear(period.startDate), clampYear(period.endDate), timeZone);
}
