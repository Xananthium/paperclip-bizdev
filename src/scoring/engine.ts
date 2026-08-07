/** Lead scoring: explainable, deterministic priority model. Source of truth
 * is docs/revenue-os/intent-scoring-spec.yaml (score_version
 * "2026-07-23.v1"). NO ML — every component with no real data source in
 * this schema is 0 with an honest `missing_data` note, never fabricated.
 *
 * `computeScore` is a PURE function (no DB access) so it is fully
 * unit-testable in isolation — see test/scoring-engine.test.ts.
 * `scoreSchool` is the DB shell that fetches evidence and calls it; its
 * signature is kept stable (`scoreSchool(tenantId, schoolId)`) since
 * src/pipeline/steps/score-lead.ts and dev scripts call it directly. */
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db/client";
import {
  signalDefs,
  signals,
  contacts,
  schools,
  tenants,
  tenantWeights,
  deals,
  leads,
  emails,
  scoreFeedback,
  suppressions,
  eventSponsors,
  raceEvents,
  signalVisible,
} from "@/db/schema";
import type { AccountType } from "@/db/schema/schools";
import {
  SCORE_VERSION,
  COMPONENT_MAX,
  DEMAND_BUCKET_MAX,
  DEMAND_SIGNAL_CATALOG,
  ENGAGEMENT_WEIGHTS,
  codeForSignalKey,
  decayWeight,
  effectiveAgeDays,
  clampScore,
  tierForScore,
  ELIGIBILITY_GATE_RESULTS,
  type DemandBucket,
  type ComponentReason,
  type ComponentBreakdown,
  type Explanation,
  type ScoreFeedbackVerdict,
} from "./spec";
import { buildEventDemandHit } from "./event-signals";

const MS_PER_DAY = 1000 * 60 * 60 * 24;
const STALE_OUTREACH_DAYS = 14;

/** FIT_ACCOUNT_TYPE points per account type (max 10). */
const FIT_ACCOUNT_TYPE_POINTS: Record<AccountType, number> = {
  high_school: 10,
  college: 10,
  // Libraries are an emerging vertical for this product — partial fit, not
  // full credit. Settled business judgment, not a placeholder.
  library: 6,
  company: 10,
};

/** Contact titles treated as evidence of a buying-role decision-maker for
 * FIT_BUYING_ROLE_COVERAGE. Matched case-insensitively as a substring. */
const DECISION_TITLE_KEYWORDS = [
  "director",
  "principal",
  "superintendent",
  "athletic",
  "technology",
  "dean",
  "administrator",
  "coach",
  "chair",
  "provost",
  // Sponsor-side buying roles. Without these no contact at a company could
  // ever earn FIT_BUYING_ROLE_COVERAGE, so a sponsor with the exact right
  // person on file would score as though we had found nobody.
  "sponsorship",
  "partnership",
  "brand",
  "marketing",
  "experiential",
  "activation",
  "vp",
  "vice president",
  "owner",
  "general manager",
  "cmo",
];

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

// ---------------------------------------------------------------------
// Pure input contract
// ---------------------------------------------------------------------

export interface DemandSignalHit {
  id: string;
  signalKey: string;
  label: string;
  matchedText: string;
  sourceUrl: string;
  detectedAt: Date;
  /** Set only for event-derived hits (src/scoring/event-signals.ts). The
   * decay clock starts at max(detectedAt, eventDate) — no decay while the
   * event is upcoming. */
  eventDate?: Date | null;
  /** Pack-driven scoring (custom customer verticals). When `bucket` is set
   * (with weight + halfLifeDays) the demand model uses these directly; when
   * null it falls back to the hardcoded SIGNAL_KEY_TO_CODE→catalog lookup,
   * so the built-in esports pack scores exactly as before. */
  bucket?: DemandBucket | null;
  weight?: number | null;
  halfLifeDays?: number | null;
  readiness?: "full" | "partial" | null;
}

export interface FitInputs {
  schoolType: AccountType;
  schoolState: string | null;
  /** undefined/empty = national territory, full geography credit. */
  territoryStates: string[] | undefined;
  contactsTotal: number;
  contactsWithDecisionTitle: number;
}

export interface EngagementInputs {
  replies: {
    emailId: string;
    repliedAt: Date;
    /** From emails.replySentiment; null/undefined = pre-classifier reply,
     * scored as neutral. */
    sentiment?: string | null;
  }[];
}

export interface RelationshipInputs {
  wonDeal: { id: string } | null;
  futureClosedLostDeal: { id: string; expectedCloseDate: Date } | null;
}

export interface RiskInputs {
  latestFeedback: { id: string; verdict: ScoreFeedbackVerdict; createdAt: Date } | null;
  staleOutreachNoReply: boolean;
  onlyInferredContacts: boolean;
}

export interface EligibilityInputs {
  suppressed: boolean;
  onlyInvalidEmailContacts: boolean;
  hasActiveDuplicateDeal: boolean;
}

export interface ScoreInputs {
  /** Injectable for deterministic tests. */
  now: Date;
  fit: FitInputs;
  demandHits: DemandSignalHit[];
  engagement: EngagementInputs;
  relationship: RelationshipInputs;
  risk: RiskInputs;
  eligibility: EligibilityInputs;
  /** Per-tenant demand base-weight overrides keyed by signalKey (the
   * `tenant_weights` table — "the tunable IP"). Overrides replace the spec
   * catalog's baseWeight for that signal only; half-life and bucket always
   * come from the catalog, and bucket caps still clamp the total, so a
   * runaway override cannot break the 35-point demand ceiling. */
  weightOverrides?: Record<string, number>;
}

// ---------------------------------------------------------------------
// computeScore — pure
// ---------------------------------------------------------------------

export function computeScore(inputs: ScoreInputs): Explanation {
  const missingData: string[] = [];
  const evidenceIds = new Set<string>();
  const observedCandidates: Date[] = [];

  // ---- Eligibility gates (evaluated first, independent of score math) ----
  const gates: { code: string; note: string }[] = [];
  if (inputs.eligibility.suppressed) {
    gates.push({ code: "SUPPRESSED", note: ELIGIBILITY_GATE_RESULTS.SUPPRESSED });
  }
  if (inputs.eligibility.onlyInvalidEmailContacts) {
    gates.push({ code: "INVALID_EMAIL", note: ELIGIBILITY_GATE_RESULTS.INVALID_EMAIL });
  }
  if (inputs.eligibility.hasActiveDuplicateDeal) {
    gates.push({
      code: "DUPLICATE_ACTIVE_OPPORTUNITY",
      note: ELIGIBILITY_GATE_RESULTS.DUPLICATE_ACTIVE_OPPORTUNITY,
    });
  }
  const eligible = gates.length === 0;
  missingData.push("MINOR_OR_STUDENT_RISK gate not evaluated (no data source)");
  missingData.push("CHANNEL_NOT_PERMITTED gate not evaluated (no data source)");

  // ---- Fit (max 40) ----
  const fitReasons: ComponentReason[] = [];

  // FIT_ACCOUNT_TYPE (max 10) — a LOOKUP, not a ternary chain. The chain had no default, so a fourth
  // account type would have landed silently in the library branch and
  // scored 6 while looking deliberate. `company` (a race sponsor) is a full
  // fit: an activation at an event they already pay for is the product.
  const accountTypePoints = FIT_ACCOUNT_TYPE_POINTS[inputs.fit.schoolType] ?? 10;
  fitReasons.push({ code: "FIT_ACCOUNT_TYPE", label: `Account type: ${inputs.fit.schoolType}`, points: accountTypePoints });

  // FIT_GEOGRAPHY (max 5)
  let geographyPoints = 0;
  const noTerritoryRestriction =
    inputs.fit.territoryStates === undefined || inputs.fit.territoryStates.length === 0;
  if (noTerritoryRestriction) {
    geographyPoints = 5;
    fitReasons.push({ code: "FIT_GEOGRAPHY", label: "National territory (no state restriction)", points: 5 });
  } else if (inputs.fit.schoolState === null) {
    missingData.push("school has no recorded state; territory fit unknown");
  } else if (inputs.fit.territoryStates!.includes(inputs.fit.schoolState)) {
    geographyPoints = 5;
    fitReasons.push({ code: "FIT_GEOGRAPHY", label: `School state (${inputs.fit.schoolState}) matches assigned territory`, points: 5 });
  }
  // else: known state outside territory — 0 points, not a missing-data case.

  // FIT_READINESS (max 10) — from raw (undecayed) demand hits.
  // Per-vertical readiness codes: full readiness = active procurement/switch
  // underway; partial readiness = a program/function being stood up. The CRM
  // codes are additive — education mappings are unchanged.
  // ACT_EVENT_OR_SPONSOR_ANNOUNCEMENT is deliberately NOT here: sponsoring
  // an event is a public trigger, not procurement readiness.
  const FULL_READINESS_CODES = ["EDU_BOARD_BUDGET_PROCUREMENT", "CRM_SWITCH_INTENT"];
  const PARTIAL_READINESS_CODES = ["EDU_PROGRAM_LAUNCH_OR_JOB", "CRM_REVOPS_HIRING"];
  let readinessPoints = 0;
  // A signal evidences readiness via its own pack flag (custom verticals) OR
  // by mapping to a known readiness code (built-in packs, unchanged).
  const hasProcurementHit = inputs.demandHits.some(
    (h) => h.readiness === "full" || FULL_READINESS_CODES.includes(codeForSignalKey(h.signalKey)),
  );
  const hasProgramHit = inputs.demandHits.some(
    (h) => h.readiness === "partial" || PARTIAL_READINESS_CODES.includes(codeForSignalKey(h.signalKey)),
  );
  if (hasProcurementHit) {
    readinessPoints = 10;
    fitReasons.push({ code: "FIT_READINESS", label: "Procurement/budget readiness evidenced", points: 10 });
  } else if (hasProgramHit) {
    readinessPoints = 5;
    fitReasons.push({ code: "FIT_READINESS", label: "Active program evidences partial adoption readiness", points: 5 });
  } else {
    missingData.push("no readiness/procurement evidence detected");
  }

  // FIT_SIZE_BUDGET_PROXY (max 10) — always 0, no such data source exists
  // anywhere in this schema.
  missingData.push("no enrollment or budget data source available");

  // FIT_BUYING_ROLE_COVERAGE (max 5)
  let buyingRolePoints = 0;
  if (inputs.fit.contactsTotal === 0) {
    missingData.push("no contacts found");
  } else if (inputs.fit.contactsWithDecisionTitle > 0) {
    buyingRolePoints = 5;
    fitReasons.push({ code: "FIT_BUYING_ROLE_COVERAGE", label: "Decision-maker title identified among contacts", points: 5 });
  } else {
    buyingRolePoints = 2;
    fitReasons.push({ code: "FIT_BUYING_ROLE_COVERAGE", label: "Contacts found, but no clear decision-maker title", points: 2 });
  }

  const fitTotal = accountTypePoints + geographyPoints + readinessPoints + buyingRolePoints;

  // ---- Demand (max 35, 3 buckets) ----
  const demandReasons: ComponentReason[] = [];
  const bucketTotals: Record<string, number> = {
    FIRST_PARTY_DEMAND: 0,
    PUBLIC_TRIGGER: 0,
    LICENSED_ACCOUNT_INTENT: 0,
  };

  // Per-signal-type cap: one contribution per distinct signalKey, keeping
  // the freshest detection (most accurate for decay) rather than the
  // first-seen row.
  const freshestByKey = new Map<string, DemandSignalHit>();
  for (const hit of inputs.demandHits) {
    const existing = freshestByKey.get(hit.signalKey);
    if (!existing || hit.detectedAt.getTime() > existing.detectedAt.getTime()) {
      freshestByKey.set(hit.signalKey, hit);
    }
  }

  if (freshestByKey.size === 0) {
    missingData.push("no first-party or public demand signals detected");
  }

  for (const hit of freshestByKey.values()) {
    // Pack-driven scoring wins (custom verticals define bucket + weight +
    // half-life on their signal defs); otherwise fall back to the hardcoded
    // catalog so the built-in packs score exactly as before.
    let code: string;
    let catalogWeight: number;
    let halfLifeDays: number;
    let bucket: DemandBucket;
    if (hit.bucket && hit.weight != null && hit.halfLifeDays != null) {
      code = hit.signalKey.toUpperCase();
      catalogWeight = hit.weight;
      halfLifeDays = hit.halfLifeDays;
      bucket = hit.bucket;
    } else {
      code = codeForSignalKey(hit.signalKey);
      const catalog = DEMAND_SIGNAL_CATALOG[code];
      catalogWeight = catalog.baseWeight;
      halfLifeDays = catalog.halfLifeDays;
      bucket = catalog.bucket;
    }
    // Tenant override applies AFTER both branches — a custom-vertical pack
    // must be as tunable as the built-in catalog.
    const ageDays = effectiveAgeDays(hit.detectedAt, hit.eventDate, inputs.now);
    const override = inputs.weightOverrides?.[hit.signalKey];
    const baseWeight =
      override !== undefined && Number.isFinite(override) ? Math.max(0, override) : catalogWeight;
    const weight = decayWeight(baseWeight, halfLifeDays, ageDays);
    bucketTotals[bucket] += weight;
    demandReasons.push({ code, label: hit.label, points: round1(weight) });
    evidenceIds.add(hit.id);
    observedCandidates.push(hit.detectedAt);
  }

  const demandTotal =
    Math.min(bucketTotals.FIRST_PARTY_DEMAND, DEMAND_BUCKET_MAX.FIRST_PARTY_DEMAND) +
    Math.min(bucketTotals.PUBLIC_TRIGGER, DEMAND_BUCKET_MAX.PUBLIC_TRIGGER) +
    Math.min(bucketTotals.LICENSED_ACCOUNT_INTENT, DEMAND_BUCKET_MAX.LICENSED_ACCOUNT_INTENT);

  // ---- Engagement (max 15) ----
  // Sentiment-weighted: an explicit "yes let's talk" is worth the
  // ENGAGEMENT_WEIGHTS it always defined (12), a neutral/unclassified reply
  // the old 3, and a decline or opt-out moves nothing (opt-out additionally
  // suppresses the contact at the poller). Cap unchanged at 15.
  const engagementReasons: ComponentReason[] = [];
  let engagementRaw = 0;
  for (const reply of inputs.engagement.replies) {
    const sentiment = reply.sentiment ?? "neutral";
    const [code, label, points] =
      sentiment === "positive"
        ? (["explicit_positive_reply", "Email reply — explicit interest", ENGAGEMENT_WEIGHTS.explicit_positive_reply] as const)
        : sentiment === "negative" || sentiment === "opt_out"
          ? (["declined_reply", sentiment === "opt_out" ? "Email reply — opt-out" : "Email reply — declined", 0] as const)
          : (["human_neutral_reply", "Email reply (human, neutral)", ENGAGEMENT_WEIGHTS.human_neutral_reply] as const);
    engagementReasons.push({ code, label, points });
    engagementRaw += points;
    evidenceIds.add(reply.emailId);
    observedCandidates.push(reply.repliedAt);
  }
  const engagementTotal = Math.min(COMPONENT_MAX.engagement, engagementRaw);
  missingData.push(
    "no meeting or click data source integrated; engagement reflects reply sentiment only",
  );

  // ---- Relationship (max 10) ----
  const relationshipReasons: ComponentReason[] = [];
  let relationshipTotal = 0;
  if (inputs.relationship.wonDeal) {
    relationshipTotal = 8;
    relationshipReasons.push({
      code: "existing_customer_or_partner",
      label: "Existing customer or partner (closed-won deal on file)",
      points: 8,
    });
    evidenceIds.add(inputs.relationship.wonDeal.id);
  } else if (inputs.relationship.futureClosedLostDeal) {
    relationshipTotal = 3;
    relationshipReasons.push({
      code: "prior_closed_lost_with_future_date",
      label: "Prior closed-lost deal with a future expected-close date",
      points: 3,
    });
    evidenceIds.add(inputs.relationship.futureClosedLostDeal.id);
    observedCandidates.push(inputs.relationship.futureClosedLostDeal.expectedCloseDate);
  }
  missingData.push("no referral, in-person-event, or champion-relationship data source available");

  // ---- Risk (deductions) ----
  // Seller feedback verdicts, all of them (previously only wrong_account
  // did anything — the other four were recorded and inert):
  //   wrong_account  -25  persistent until superseded by newer feedback
  //   duplicate      -20  persistent — a duplicate stays a duplicate
  //   wrong_timing   -15  SNOOZE: expires after 90 days, so the account
  //                       re-surfaces on its own when "later" arrives
  //   bad_evidence   -10  60-day trust haircut; the precise fix is
  //                       invalidating the bad signal on the lead page,
  //                       which removes it from scoring and REACH entirely
  //   useful          —   recorded for calibration, no deduction
  const riskReasons: ComponentReason[] = [];
  let riskTotal = 0;
  const feedback = inputs.risk.latestFeedback;
  if (feedback) {
    const feedbackAgeDays = (inputs.now.getTime() - feedback.createdAt.getTime()) / 86_400_000;
    let deduction: { code: string; label: string; points: number } | null = null;
    if (feedback.verdict === "wrong_account") {
      deduction = { code: "poor_fit_manual_feedback", label: "Seller feedback: wrong account", points: 25 };
    } else if (feedback.verdict === "duplicate") {
      deduction = { code: "duplicate_manual_feedback", label: "Seller feedback: duplicate account — merge or disqualify", points: 20 };
    } else if (feedback.verdict === "wrong_timing" && feedbackAgeDays <= 90) {
      deduction = {
        code: "wrong_timing_snooze",
        label: `Seller feedback: wrong timing — snoozed (${Math.max(0, Math.ceil(90 - feedbackAgeDays))}d left)`,
        points: 15,
      };
    } else if (feedback.verdict === "bad_evidence" && feedbackAgeDays <= 60) {
      deduction = { code: "bad_evidence_feedback", label: "Seller feedback: evidence flagged wrong — verify before outreach", points: 10 };
    }
    if (deduction) {
      riskTotal += deduction.points;
      riskReasons.push(deduction);
      evidenceIds.add(feedback.id);
      observedCandidates.push(feedback.createdAt);
    }
  }
  if (inputs.risk.staleOutreachNoReply) {
    riskTotal += 10;
    riskReasons.push({
      code: "repeated_no_response_after_approved_cadence",
      label: "No reply after approved outreach cadence",
      points: 10,
    });
  }
  if (inputs.risk.onlyInferredContacts) {
    riskTotal += 10;
    riskReasons.push({ code: "low_evidence_confidence", label: "Only inferred (unverified) contact emails on file", points: 10 });
  }
  missingData.push(
    "stale_employment and uncertain_entity_match risk signals not evaluated (no data source)",
  );

  // ---- Final score/tier ----
  const score = clampScore(fitTotal + demandTotal + engagementTotal + relationshipTotal - riskTotal);
  const tier = tierForScore(score);

  const componentBreakdown: ComponentBreakdown = {
    fit: { total: fitTotal, max: 40, reasons: fitReasons },
    demand: { total: demandTotal, max: 35, reasons: demandReasons },
    engagement: { total: engagementTotal, max: 15, reasons: engagementReasons },
    relationship: { total: relationshipTotal, max: 10, reasons: relationshipReasons },
    risk: { total: riskTotal, reasons: riskReasons },
  };

  const allPositiveReasons = [
    ...fitReasons,
    ...demandReasons,
    ...engagementReasons,
    ...relationshipReasons,
  ].filter((r) => r.points > 0);
  const topPositiveReasons = [...allPositiveReasons]
    .sort((a, b) => b.points - a.points)
    .slice(0, 3)
    .map((r) => `${r.label} (+${r.points})`);
  const topNegativeReasons = [...riskReasons]
    .sort((a, b) => b.points - a.points)
    .slice(0, 3)
    .map((r) => `${r.label} (-${r.points})`);

  const observedAt =
    observedCandidates.length > 0
      ? new Date(Math.max(...observedCandidates.map((d) => d.getTime()))).toISOString()
      : null;

  return {
    score,
    score_version: SCORE_VERSION,
    calculated_at: inputs.now.toISOString(),
    eligible,
    tier,
    component_breakdown: componentBreakdown,
    top_positive_reasons: topPositiveReasons,
    top_negative_reasons: topNegativeReasons,
    evidence_ids: Array.from(evidenceIds),
    observed_at: observedAt,
    missing_data: missingData,
    gates,
  };
}

// ---------------------------------------------------------------------
// scoreSchool — DB shell
// ---------------------------------------------------------------------

/** Back-compat alias — prefer `Explanation` in new code. */
export type ScoreResult = Explanation;

export async function scoreSchool(tenantId: string, schoolId: string): Promise<Explanation> {
  const [[school], [tenant], demandRows, contactRows, dealRows, [lead], sponsorEventRows, weightRows] = await Promise.all([
    db.select().from(schools).where(eq(schools.id, schoolId)),
    db.select().from(tenants).where(eq(tenants.id, tenantId)),
    db
      .select({
        id: signals.id,
        signalKey: signalDefs.key,
        label: signalDefs.label,
        matchedText: signals.matchedText,
        sourceUrl: signals.sourceUrl,
        detectedAt: signals.detectedAt,
        // Pack-driven scoring columns — null on built-in packs (catalog
        // fallback), set by custom customer packs.
        bucket: signalDefs.bucket,
        weight: signalDefs.defaultWeight,
        halfLifeDays: signalDefs.halfLifeDays,
        readiness: signalDefs.readiness,
      })
      .from(signals)
      .innerJoin(signalDefs, eq(signals.signalDefId, signalDefs.id))
      .where(and(eq(signals.schoolId, schoolId), signalVisible())),
    db
      .select()
      .from(contacts)
      .where(and(eq(contacts.tenantId, tenantId), eq(contacts.schoolId, schoolId))),
    db.select().from(deals).where(and(eq(deals.tenantId, tenantId), eq(deals.schoolId, schoolId))),
    db.select().from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.schoolId, schoolId))),
    db
      .select({
        sponsorLinkId: eventSponsors.id,
        eventId: raceEvents.id,
        eventName: raceEvents.name,
        eventDate: raceEvents.eventDate,
        endDate: raceEvents.endDate,
        eventUrl: raceEvents.url,
        tier: eventSponsors.tier,
        linkedAt: eventSponsors.createdAt,
      })
      .from(eventSponsors)
      .innerJoin(raceEvents, eq(eventSponsors.eventId, raceEvents.id))
      .where(and(eq(eventSponsors.schoolId, schoolId), eq(eventSponsors.tenantId, tenantId))),
    db
      .select({ key: signalDefs.key, weight: tenantWeights.weight })
      .from(tenantWeights)
      .innerJoin(signalDefs, eq(tenantWeights.signalDefId, signalDefs.id))
      .where(eq(tenantWeights.tenantId, tenantId)),
  ]);

  const weightOverrides: Record<string, number> = {};
  for (const row of weightRows) weightOverrides[row.key] = row.weight;

  if (!school) throw new Error(`school ${schoolId} not found`);
  if (!tenant) throw new Error(`tenant ${tenantId} not found`);

  const now = new Date();
  const eventHit = buildEventDemandHit(sponsorEventRows, now);

  // ---- Fit inputs ----
  // Tenant-configurable decision titles (seeded from the pack's
  // config.decisionTitleKeywords) so business verticals recognize their own
  // buyer map; unset = the built-in defaults, unchanged.
  const titleKeywords = tenant.settings?.decisionTitleKeywords?.length
    ? tenant.settings.decisionTitleKeywords.map((kw: string) => kw.toLowerCase())
    : DECISION_TITLE_KEYWORDS;
  const contactsWithDecisionTitle = contactRows.filter(
    (c) => c.title && titleKeywords.some((kw) => c.title!.toLowerCase().includes(kw)),
  ).length;

  const territoryStates = tenant.settings?.territoryStates;

  // ---- Eligibility / risk shared facts ----
  const contactEmails = contactRows.map((c) => c.email).filter((e): e is string => !!e);
  const onlyInferredContacts =
    contactRows.length > 0 && contactRows.every((c) => c.emailConfidence === "inferred");

  const suppressionRows = contactEmails.length
    ? await db
        .select()
        .from(suppressions)
        .where(and(eq(suppressions.tenantId, tenantId), inArray(suppressions.email, contactEmails)))
    : [];
  const suppressed = suppressionRows.length > 0;

  // ---- Deal-derived facts ----
  const wonDealRow = dealRows.find((d) => d.stage === "closed_won");
  const futureClosedLostRow = dealRows.find(
    (d) => d.stage === "closed_lost" && d.expectedCloseDate && new Date(d.expectedCloseDate) > now,
  );
  const hasActiveDuplicateDeal = dealRows.some(
    (d) => d.stage !== "closed_won" && d.stage !== "closed_lost",
  );

  // ---- Lead-dependent facts (emails, feedback) ----
  let replies: { emailId: string; repliedAt: Date }[] = [];
  let staleOutreachNoReply = false;
  let latestFeedback: { id: string; verdict: ScoreFeedbackVerdict; createdAt: Date } | null = null;

  if (lead) {
    const emailRows = await db.select().from(emails).where(eq(emails.leadId, lead.id));
    replies = emailRows
      .filter((e) => e.repliedAt)
      .map((e) => ({ emailId: e.id, repliedAt: e.repliedAt as Date, sentiment: e.replySentiment }));
    const staleCutoff = new Date(now.getTime() - STALE_OUTREACH_DAYS * MS_PER_DAY);
    staleOutreachNoReply = emailRows.some(
      (e) => e.sentAt !== null && e.sentAt <= staleCutoff && e.repliedAt === null,
    );

    const [feedbackRow] = await db
      .select()
      .from(scoreFeedback)
      .where(eq(scoreFeedback.leadId, lead.id))
      .orderBy(desc(scoreFeedback.createdAt))
      .limit(1);
    if (feedbackRow) {
      latestFeedback = {
        id: feedbackRow.id,
        verdict: feedbackRow.verdict,
        createdAt: feedbackRow.createdAt,
      };
    }
  }

  const inputs: ScoreInputs = {
    now,
    fit: {
      schoolType: school.type,
      schoolState: school.state,
      territoryStates,
      contactsTotal: contactRows.length,
      contactsWithDecisionTitle,
    },
    demandHits: [
      ...demandRows.map((r) => ({
        id: r.id,
        signalKey: r.signalKey,
        label: r.label,
        matchedText: r.matchedText,
        sourceUrl: r.sourceUrl,
        detectedAt: r.detectedAt,
        bucket: r.bucket,
        weight: r.weight,
        halfLifeDays: r.halfLifeDays,
        readiness: r.readiness,
      })),
      // Derived, not stored: event sponsorship demand from the live
      // event_sponsors ⋈ race_events join (self-heals on unlink/date edits).
      ...(eventHit ? [eventHit] : []),
    ],
    engagement: { replies },
    relationship: {
      wonDeal: wonDealRow ? { id: wonDealRow.id } : null,
      futureClosedLostDeal: futureClosedLostRow
        ? { id: futureClosedLostRow.id, expectedCloseDate: new Date(futureClosedLostRow.expectedCloseDate as string) }
        : null,
    },
    risk: {
      latestFeedback,
      staleOutreachNoReply,
      onlyInferredContacts,
    },
    eligibility: {
      suppressed,
      onlyInvalidEmailContacts: onlyInferredContacts,
      hasActiveDuplicateDeal,
    },
    ...(weightRows.length > 0 ? { weightOverrides } : {}),
  };

  return computeScore(inputs);
}
