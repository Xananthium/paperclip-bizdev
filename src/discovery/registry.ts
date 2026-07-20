/** The permanent seen-registry.
 *
 * Discovery engines ask shouldEvaluate() BEFORE spending a search or a
 * crawl, and call recordVerdict() after judging. The expensive half is the
 * rejects: a daily league-roster sweep re-meets the same seminaries and
 * cosmetology schools every run, and each one costs a full research cycle
 * unless the "no" is written down permanently.
 *
 * This is deliberately NOT the `pages` cache — that stores page content on
 * a 30-day TTL, this stores decisions and never expires. */
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import {
  evaluatedSources,
  type EvaluationVerdict,
  type DiscoverySourceEngine,
} from "@/db/schema";

/** Leading words that carry no identity — stripped repeatedly, so
 * "The University of Texas" and "University of Texas" and "Texas" all
 * collapse to the same key. Order matters: longest phrases first. */
const LEADING_NOISE =
  /^(?:the|university of the|university of|universities of|college of the|college of|school of|institute of)\s+/;

/** Normalized identity for an institution name. Trims, case-folds, strips
 * accents and punctuation, expands "&", and removes common leading words.
 * Exported so the feed engine derives the same key the registry stores. */
export function normalizeInstitutionName(raw: string): string {
  let key = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // combining accents
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ") // punctuation -> space
    .replace(/\s+/g, " ")
    .trim();

  // Repeat: "the university of texas" needs two passes.
  let previous = "";
  while (key !== previous) {
    previous = key;
    key = key.replace(LEADING_NOISE, "").trim();
  }
  return key;
}

export interface SourceIdentity {
  /** IPEDS UNITID, when the institution matched the federal directory. */
  ncesId?: string | null;
  /** Institution name exactly as encountered. Normalized internally. */
  name: string;
  /** Two-letter state code. Upper-cased internally. */
  state: string;
}

interface ResolvedIdentity {
  ncesId: string | null;
  nameKey: string;
  rawName: string;
  state: string;
}

function resolve(identity: SourceIdentity): ResolvedIdentity {
  const rawName = identity.name.trim();
  if (!rawName) throw new Error("registry: identity.name is required");
  const nameKey = normalizeInstitutionName(rawName);
  if (!nameKey) throw new Error(`registry: name "${rawName}" normalized to empty`);
  const state = identity.state.trim().toUpperCase();
  if (!state) throw new Error(`registry: identity.state is required (name "${rawName}")`);
  return { ncesId: identity.ncesId?.trim() || null, nameKey, rawName, state };
}

/** Existing row for this identity, matched on nces_id first (the stronger
 * key) then falling back to the always-present name_key + state. */
async function findExisting(tenantId: string, id: ResolvedIdentity) {
  if (id.ncesId) {
    const [byNces] = await db
      .select()
      .from(evaluatedSources)
      .where(
        and(
          eq(evaluatedSources.tenantId, tenantId),
          eq(evaluatedSources.ncesId, id.ncesId),
        ),
      );
    if (byNces) return byNces;
  }
  const [byName] = await db
    .select()
    .from(evaluatedSources)
    .where(
      and(
        eq(evaluatedSources.tenantId, tenantId),
        eq(evaluatedSources.nameKey, id.nameKey),
        eq(evaluatedSources.state, id.state),
      ),
    );
  return byName ?? null;
}

/** False when this institution has already been judged and is not yet due
 * for another look — i.e. recheckAfter is NULL (never) or still ahead of
 * now. A "pending" row is a claim, not a judgment, so it stays evaluable
 * unless it carries an explicit recheckAfter; otherwise a run that crashed
 * mid-evaluation would wedge that institution permanently. */
export async function shouldEvaluate(
  tenantId: string,
  identity: SourceIdentity,
): Promise<boolean> {
  const id = resolve(identity);
  const existing = await findExisting(tenantId, id);
  if (!existing) return true;
  if (existing.verdict === "pending" && !existing.recheckAfter) return true;
  if (!existing.recheckAfter) return false;
  return existing.recheckAfter.getTime() <= Date.now();
}

export interface VerdictInput {
  verdict: EvaluationVerdict;
  sourceEngine: DiscoverySourceEngine;
  /** Why — "cosmetology school", "no program yet", "404 on 3 attempts". */
  reason?: string | null;
  /** NULL/omitted = never recheck. Set a date for verdicts about TIMING
   * rather than fitness ("no program yet" → ~12 months out). */
  recheckAfter?: Date | null;
}

/** Upsert this institution's verdict. Safe to call repeatedly; a later
 * evaluation overwrites the earlier one and back-fills ncesId if the
 * institution was first seen without an IPEDS match. */
export async function recordVerdict(
  tenantId: string,
  identity: SourceIdentity,
  input: VerdictInput,
): Promise<void> {
  const id = resolve(identity);
  const values = {
    tenantId,
    ncesId: id.ncesId,
    nameKey: id.nameKey,
    rawName: id.rawName,
    state: id.state,
    verdict: input.verdict,
    reason: input.reason ?? null,
    sourceEngine: input.sourceEngine,
    recheckAfter: input.recheckAfter ?? null,
    evaluatedAt: new Date(),
  };

  // Match by nces_id first when we have one: the same institution can turn
  // up under a different spelling, and updating that row by id avoids
  // tripping the partial unique index with a second row.
  const existing = await findExisting(tenantId, id);
  if (existing) {
    await db
      .update(evaluatedSources)
      .set(values)
      .where(eq(evaluatedSources.id, existing.id));
    return;
  }

  await db
    .insert(evaluatedSources)
    .values(values)
    .onConflictDoUpdate({
      target: [
        evaluatedSources.tenantId,
        evaluatedSources.nameKey,
        evaluatedSources.state,
      ],
      set: values,
    });
}

/** Convenience for the common "reject forever" case. */
export async function rejectPermanently(
  tenantId: string,
  identity: SourceIdentity,
  reason: string,
  sourceEngine: DiscoverySourceEngine,
): Promise<void> {
  await recordVerdict(tenantId, identity, {
    verdict: "rejected",
    reason,
    sourceEngine,
    recheckAfter: null,
  });
}

/** Months-from-now helper for verdicts that are about timing, not fitness. */
export function recheckInMonths(months: number): Date {
  const at = new Date();
  at.setMonth(at.getMonth() + months);
  return at;
}
