/** Pure due-ness check for the nightly event rescore sweep. No DB imports,
 * no side effects — mirrors the discipline of
 * src/deals/protection-sweep-selectors.ts. */
import { isUpcoming, daysOut, type RaceEventLike } from "@/events/split";

/** Stop rescoring for events that ended more than this many days ago.
 * 60/14 ≈ 4.3 half-lives of ACT_EVENT_OR_SPONSOR_ANNOUNCEMENT (halfLife 14,
 * base 10): the residual weight is ≈0.5 points — below rounding relevance,
 * so further nightly rescores would burn work moving nothing. */
export const EVENT_RESCORE_PAST_WINDOW_DAYS = 60;

/** True while the event still moves scores: upcoming (holds the full
 * undecayed weight — this also backfills sponsor links created before the
 * feature shipped, on the first night), or ended within the past window
 * (decay is actively dragging the score down). Inclusive (`<=`) at the
 * 60-day boundary, same reasoning as the protection-sweep selectors: the
 * sweep runs once daily, so an exclusive bound could strand a row exactly
 * on the boundary for an extra day. */
export function needsEventRescore(event: RaceEventLike, now: Date): boolean {
  if (isUpcoming(event, now)) return true;
  const daysSinceEnd = -daysOut(event.endDate ?? event.eventDate, now);
  return daysSinceEnd <= EVENT_RESCORE_PAST_WINDOW_DAYS;
}
