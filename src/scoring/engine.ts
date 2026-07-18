/** Lead scoring: deterministic, explainable weighted sum.
 * Weights: tenant_weights override → signal_defs.default_weight.
 * Each contributing signal carries its matched text + source URL so the
 * score breakdown is auditable evidence, not a black box. */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import {
  signalDefs,
  signals,
  tenantWeights,
  contacts,
  type ScoreBreakdownEntry,
} from "@/db/schema";

const NO_CONTACT_PENALTY = -15;
const MAX_SCORE = 100;
const MIN_SCORE = 0;

export interface ScoreResult {
  score: number;
  breakdown: ScoreBreakdownEntry[];
}

export async function scoreSchool(
  tenantId: string,
  schoolId: string,
): Promise<ScoreResult> {
  const detected = await db
    .select({
      signalDefId: signals.signalDefId,
      matchedText: signals.matchedText,
      sourceUrl: signals.sourceUrl,
      key: signalDefs.key,
      label: signalDefs.label,
      defaultWeight: signalDefs.defaultWeight,
    })
    .from(signals)
    .innerJoin(signalDefs, eq(signals.signalDefId, signalDefs.id))
    .where(eq(signals.schoolId, schoolId));

  const defIds = Array.from(new Set(detected.map((d) => d.signalDefId)));
  const overrides = defIds.length
    ? await db
        .select()
        .from(tenantWeights)
        .where(
          and(
            eq(tenantWeights.tenantId, tenantId),
            inArray(tenantWeights.signalDefId, defIds),
          ),
        )
    : [];
  const overrideByDef = new Map(overrides.map((o) => [o.signalDefId, o.weight]));

  // A signal counts once per school no matter how many pages matched;
  // keep the first evidence row per signal def.
  const seen = new Set<string>();
  const breakdown: ScoreBreakdownEntry[] = [];
  for (const d of detected) {
    if (seen.has(d.signalDefId)) continue;
    seen.add(d.signalDefId);
    breakdown.push({
      signalKey: d.key,
      label: d.label,
      weight: overrideByDef.get(d.signalDefId) ?? d.defaultWeight,
      matchedText: d.matchedText,
      sourceUrl: d.sourceUrl,
    });
  }

  const contactRows = await db
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.schoolId, schoolId), eq(contacts.tenantId, tenantId)));
  if (contactRows.length === 0) {
    breakdown.push({
      signalKey: "no_contact_found",
      label: "No contact found",
      weight: NO_CONTACT_PENALTY,
      matchedText: "",
      sourceUrl: "",
    });
  }

  const raw = breakdown.reduce((sum, b) => sum + b.weight, 0);
  const score = Math.max(MIN_SCORE, Math.min(MAX_SCORE, raw));
  return { score, breakdown };
}
