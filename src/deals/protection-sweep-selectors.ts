/** Pure due-ness checks for the protection sweep. No DB imports, no side
 * effects — mirrors the discipline of `src/deals/dates.ts` so the sweep's
 * decision logic can be unit-tested without a database or a mocked clock
 * threaded through a job handler. */

/** A `pending_review` row is due for the deemed-accept path once its review
 * window has elapsed. Inclusive (`<=`) at the boundary: a manager who never
 * decides is deemed to have accepted the instant the window closes, not
 * strictly after it — otherwise the sweep (which runs once daily) could
 * leave a row sitting exactly on the boundary for an entire extra day. */
export function isDueForAutoAccept(
  row: { status: string; reviewDueAt: Date },
  now: Date,
): boolean {
  return row.status === "pending_review" && row.reviewDueAt.getTime() <= now.getTime();
}

/** An `accepted` row is due for expiry once its protection window has
 * elapsed. Same inclusive-boundary reasoning as `isDueForAutoAccept` above. */
export function isDueForExpiry(
  row: { status: string; protectionExpiresAt: Date },
  now: Date,
): boolean {
  return row.status === "accepted" && row.protectionExpiresAt.getTime() <= now.getTime();
}
