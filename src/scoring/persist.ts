/** Single source of truth for writing a computed score: updates the live
 * `leads` row and appends an immutable `scoreSnapshots` history row. Used by
 * score-lead.ts, scripts/dev/apply-weights.ts, and
 * scripts/dev/rescore-all.ts — do not duplicate this write logic. */
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { leads, scoreSnapshots } from "@/db/schema";
import type { Explanation } from "./spec";

export async function persistScore(
  tenantId: string,
  leadId: string,
  explanation: Explanation,
): Promise<void> {
  const roundedScore = Math.round(explanation.score);

  await db
    .update(leads)
    .set({
      score: roundedScore,
      scoreTier: explanation.tier,
      eligible: explanation.eligible,
      scoreVersion: explanation.score_version,
      scoreBreakdown: explanation,
      updatedAt: new Date(),
    })
    .where(eq(leads.id, leadId));

  await db.insert(scoreSnapshots).values({
    tenantId,
    leadId,
    score: roundedScore,
    tier: explanation.tier,
    eligible: explanation.eligible,
    scoreVersion: explanation.score_version,
    breakdown: explanation as unknown as Record<string, unknown>,
    calculatedAt: new Date(explanation.calculated_at),
  });
}
