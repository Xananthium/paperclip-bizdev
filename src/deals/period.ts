/** Pure calendar-month period helpers. No DB imports, no side effects.
 *
 * A "period" is the string form `"YYYY-MM"` used throughout the commission
 * statement/pipeline reporting surface to mean "one calendar month". */

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface MonthBounds {
  /** Inclusive start of the month, `YYYY-MM-DD`. */
  start: string;
  /** EXCLUSIVE end of the month (first day of the following month),
   * `YYYY-MM-DD`. Callers must filter with `>= start` AND `< end` — never
   * `<= end`. */
  end: string;
}

/** Validates `period` (`"YYYY-MM"`) and returns its inclusive start / exclusive
 * end as `YYYY-MM-DD` date strings, suitable for comparison against a
 * Postgres `date` column. Throws a descriptive `Error` for anything that
 * doesn't match `/^\d{4}-(0[1-9]|1[0-2])$/` (rejects out-of-range months
 * like "13", single-digit months like "1", and non-numeric input). */
export function getMonthBounds(period: string): MonthBounds {
  if (!PERIOD_RE.test(period)) {
    throw new Error(
      `Invalid period "${period}": expected "YYYY-MM" with a month between 01 and 12`,
    );
  }

  const [yearStr, monthStr] = period.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);

  // Date.UTC naturally rolls month 12 over into January of the next year,
  // so December needs no special-casing here.
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 1));

  return {
    start: start.toISOString().slice(0, 10),
    end: end.toISOString().slice(0, 10),
  };
}

/** The current UTC month as a `"YYYY-MM"` period string. */
export function currentPeriod(): string {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}
