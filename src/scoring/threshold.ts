/** Outreach quality gate: the minimum lead score that earns a draft.
 *
 * Pure — no DB, no env. The pipeline reads the tenant's configured value
 * (TenantSettings.minLeadScoreToDraft) and calls meetsDraftThreshold before
 * drafting; everything below the bar stops at `scored` and never reaches
 * the approvals queue.
 *
 * IMPORTANT, and the reason the default is 0 rather than a number that
 * sounds good: the score is out of 100 across Fit (max 40) + Demand +
 * Engagement + Relationship - Risk, and a COLD prospect scores 0 on both
 * Engagement and Relationship by definition — those components only move
 * once someone replies, meets, or converts. So a perfect cold lead lands in
 * the 50s, not the 90s. A threshold set in the 70s is not "high standards",
 * it is an outreach freeze. Pick the number against the real distribution
 * (Settings -> Outreach shows the live count that qualifies). */

/** Off by default: an unset threshold must never silently silence a
 * tenant's outreach. */
export const DEFAULT_MIN_LEAD_SCORE = 0;

export const MIN_LEAD_SCORE_FLOOR = 0;
export const MIN_LEAD_SCORE_CEILING = 100;

export function normalizeThreshold(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return DEFAULT_MIN_LEAD_SCORE;
  }
  return Math.min(MIN_LEAD_SCORE_CEILING, Math.max(MIN_LEAD_SCORE_FLOOR, Math.round(value)));
}

/** Does this lead clear the bar? A threshold of 0 lets everything through
 * (the gate is off). An unscored lead (null) never clears a bar above 0 —
 * we do not guess in favour of sending. */
export function meetsDraftThreshold(
  score: number | null | undefined,
  threshold: number | undefined | null,
): boolean {
  const bar = normalizeThreshold(threshold);
  if (bar <= 0) return true;
  if (score === null || score === undefined) return false;
  return score >= bar;
}
