/** Pure shape-discrimination helpers for `leads.scoreBreakdown`, which is
 * typed `ScoreBreakdownEntry[] | Explanation` — legacy rows (scored before
 * Wave 3) are still a flat array in the DB; rows scored under the new
 * engine are the structured `Explanation` object. Both `app/(app)/leads/
 * [id]/page.tsx` and `app/(app)/approvals/page.tsx` branch on shape via
 * these instead of duplicating the discrimination logic. */
import type { ScoreBreakdownEntry } from "@/db/schema";
import type { Explanation } from "./spec";

export function isExplanation(
  breakdown: ScoreBreakdownEntry[] | Explanation,
): breakdown is Explanation {
  return !Array.isArray(breakdown);
}

/** Labels of every positive-contributing reason, regardless of shape. */
export function positiveLabels(breakdown: ScoreBreakdownEntry[] | Explanation): string[] {
  if (isExplanation(breakdown)) {
    const { fit, demand, engagement, relationship } = breakdown.component_breakdown;
    return [...fit.reasons, ...demand.reasons, ...engagement.reasons, ...relationship.reasons]
      .filter((r) => r.points > 0)
      .map((r) => r.label);
  }
  return breakdown.filter((entry) => entry.weight > 0).map((entry) => entry.label);
}

/** Labels of every negative-contributing (risk) reason, regardless of shape. */
export function negativeLabels(breakdown: ScoreBreakdownEntry[] | Explanation): string[] {
  if (isExplanation(breakdown)) {
    return breakdown.component_breakdown.risk.reasons.map((r) => r.label);
  }
  return breakdown.filter((entry) => entry.weight < 0).map((entry) => entry.label);
}
