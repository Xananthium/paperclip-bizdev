/** Pure date math for the deals/protection domain. No DB imports, no side
 * effects — every function returns a NEW Date and never mutates its
 * argument, so callers can safely pass around shared Date instances. */

/** Adds `n` business days (Mon–Fri) to `from`, skipping Saturdays and
 * Sundays. Holidays are explicitly out of scope. Supports negative `n` to
 * walk backwards. Does not mutate `from`. */
export function addBusinessDays(from: Date, n: number): Date {
  const result = new Date(from.getTime());
  const step = n >= 0 ? 1 : -1;
  let remaining = Math.abs(n);

  while (remaining > 0) {
    result.setDate(result.getDate() + step);
    const day = result.getDay();
    if (day !== 0 && day !== 6) {
      remaining -= 1;
    }
  }

  return result;
}

/** Adds `months` calendar months to `date`, clamping the day-of-month to the
 * last valid day of the target month when the source day doesn't exist
 * there (e.g. Jan 31 + 1 month lands on Feb 28/29, not Mar 3). Time-of-day
 * is preserved. Does not mutate `date`. */
function addMonths(date: Date, months: number): Date {
  const result = new Date(date.getTime());
  const originalDay = result.getDate();

  // Pin to the 1st before shifting months, so JS's own day-overflow rollover
  // (e.g. setting month to February while day=31) never fires.
  result.setDate(1);
  result.setMonth(result.getMonth() + months);

  const daysInTargetMonth = new Date(
    result.getFullYear(),
    result.getMonth() + 1,
    0,
  ).getDate();
  result.setDate(Math.min(originalDay, daysInTargetMonth));

  return result;
}

/** A registered account has 5 business days for a manager to accept or
 * reject it before it's overdue for review. */
export function reviewDueAt(registeredAt: Date): Date {
  return addBusinessDays(registeredAt, 5);
}

/** An accepted account's protection window is the LATER of:
 *  - 24 months from registration (a hard ceiling regardless of activity), or
 *  - 12 months from the most recent qualifying activity (or registration,
 *    if there has been none yet) — so active work keeps extending the
 *    protection, while a dormant account still eventually expires. */
export function protectionExpiresAt(
  registeredAt: Date,
  lastActivityAt: Date | null,
): Date {
  const fromRegistration = addMonths(registeredAt, 24);
  const fromActivity = addMonths(lastActivityAt ?? registeredAt, 12);

  return fromRegistration.getTime() >= fromActivity.getTime()
    ? fromRegistration
    : fromActivity;
}
