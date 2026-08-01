/** Pure, deterministic scoring contract — the source of truth is
 * docs/revenue-os/intent-scoring-spec.yaml (score_version
 * "2026-07-23.v1"). Zero DB imports so this module (and the `Explanation`
 * type it exports) can be imported from `src/db/schema/schools.ts` without
 * creating a circular runtime dependency, and so `computeScore` can be
 * unit-tested with no database at all.
 *
 * NO ML. Every component with no real data source in this schema is 0 with
 * an honest `missing_data` string — never guessed, never fabricated. */
import type { ScoreFeedbackVerdict } from "@/db/schema";

export const SCORE_VERSION = "2026-07-23.v1";

export const COMPONENT_MAX = {
  fit: 40,
  demand: 35,
  engagement: 15,
  relationship: 10,
} as const;

export type DemandBucket =
  | "FIRST_PARTY_DEMAND"
  | "PUBLIC_TRIGGER"
  | "LICENSED_ACCOUNT_INTENT";

export const DEMAND_BUCKET_MAX: Record<DemandBucket, number> = {
  FIRST_PARTY_DEMAND: 15,
  PUBLIC_TRIGGER: 12,
  LICENSED_ACCOUNT_INTENT: 8,
};

export type Tier = "P1" | "P2" | "P3" | "monitor";

/** Cutoffs are calibrated to the COLD-lead range, not the theoretical 100:
 * Engagement (15) and Relationship (10) are zero for any prospect who has
 * never replied or bought, and 10 fit points (size/budget proxy) have no
 * data source — so a perfect cold lead lands in the 50s-60s (see
 * threshold.ts and docs/revenue-os/SCORING-V2-GAP.md test vectors). The old
 * cutoffs (80/60/40) made P1 unreachable and parked everything real in
 * P3/monitor, which is why nothing in the product bothered reading the tier. */
export const TIERS: { name: Tier; min: number; action: string }[] = [
  { name: "P1", min: 55, action: "human_review_today" },
  { name: "P2", min: 40, action: "review_within_3_business_days" },
  { name: "P3", min: 25, action: "research_or_nurture" },
  { name: "monitor", min: 0, action: "no_automated_outbound" },
];

/** P1 >= 55, P2 >= 40, P3 >= 25, else "monitor". */
export function tierForScore(score: number): Tier {
  for (const tier of TIERS) {
    if (score >= tier.min) return tier.name;
  }
  return "monitor";
}

export function clampScore(n: number): number {
  return Math.max(0, Math.min(100, n));
}

export type EligibilityGateCode =
  | "SUPPRESSED"
  | "INVALID_EMAIL"
  | "DUPLICATE_ACTIVE_OPPORTUNITY";

/** Spec `result` string for each gate this tenant's data can actually
 * evaluate. MINOR_OR_STUDENT_RISK and CHANNEL_NOT_PERMITTED exist in the
 * yaml but have no data source here — see missing_data notes in
 * computeScore, they are never evaluated. */
export const ELIGIBILITY_GATE_RESULTS: Record<EligibilityGateCode, string> = {
  SUPPRESSED: "ineligible",
  INVALID_EMAIL: "ineligible_for_email",
  DUPLICATE_ACTIVE_OPPORTUNITY: "route_to_existing_owner",
};

export interface DemandSignalCatalogEntry {
  code: string;
  baseWeight: number;
  halfLifeDays: number;
  bucket: DemandBucket;
  sourceTypes: ("first_party" | "public" | "manual")[];
}

/** Full signal_catalog from the yaml. The `education` codes are reachable
 * from this tenant's signalDefs (via SIGNAL_KEY_TO_CODE below), and
 * ACT_EVENT_OR_SPONSOR_ANNOUNCEMENT is live via the synthetic
 * `event_sponsorship` key (derived from event_sponsors at score time, see
 * src/scoring/event-signals.ts). The `equipment` (EQ_*) codes and the two
 * remaining ACT_* codes are defined for fidelity to the yaml and are
 * intentionally unused; that is expected, not a bug. */
export const DEMAND_SIGNAL_CATALOG: Record<string, DemandSignalCatalogEntry> = {
  // --- education (the only vertical with real data in this schema) ---
  EDU_QUOTE_OR_CONSULT: {
    code: "EDU_QUOTE_OR_CONSULT",
    baseWeight: 15,
    halfLifeDays: 30,
    bucket: "FIRST_PARTY_DEMAND",
    sourceTypes: ["first_party"],
  },
  EDU_BOARD_BUDGET_PROCUREMENT: {
    code: "EDU_BOARD_BUDGET_PROCUREMENT",
    baseWeight: 12,
    halfLifeDays: 45,
    bucket: "PUBLIC_TRIGGER",
    sourceTypes: ["public"],
  },
  EDU_PROGRAM_LAUNCH_OR_JOB: {
    code: "EDU_PROGRAM_LAUNCH_OR_JOB",
    baseWeight: 8,
    halfLifeDays: 45,
    bucket: "PUBLIC_TRIGGER",
    sourceTypes: ["public"],
  },
  EDU_HIGH_VALUE_SITE_ACTIVITY: {
    code: "EDU_HIGH_VALUE_SITE_ACTIVITY",
    baseWeight: 6,
    halfLifeDays: 14,
    bucket: "FIRST_PARTY_DEMAND",
    sourceTypes: ["first_party"],
  },

  // --- equipment (yaml fidelity only — no signalDefs.key maps here today) ---
  EQ_CONFIG_OR_QUOTE: {
    code: "EQ_CONFIG_OR_QUOTE",
    baseWeight: 15,
    halfLifeDays: 30,
    bucket: "FIRST_PARTY_DEMAND",
    sourceTypes: ["first_party"],
  },
  EQ_SITE_SURVEY_OR_TARGET_DATE: {
    code: "EQ_SITE_SURVEY_OR_TARGET_DATE",
    baseWeight: 12,
    halfLifeDays: 30,
    bucket: "FIRST_PARTY_DEMAND",
    sourceTypes: ["first_party", "manual"],
  },
  EQ_PRICING_INSTALL_ACTIVITY: {
    code: "EQ_PRICING_INSTALL_ACTIVITY",
    baseWeight: 6,
    halfLifeDays: 14,
    bucket: "FIRST_PARTY_DEMAND",
    sourceTypes: ["first_party"],
  },

  // --- activation ---
  // ACT_BRIEF_OR_AVAILABILITY and ACT_HIGH_VALUE_SITE_ACTIVITY are yaml
  // fidelity only (they need a manual-signal feature / a first-party
  // analytics source that don't exist yet).
  ACT_BRIEF_OR_AVAILABILITY: {
    code: "ACT_BRIEF_OR_AVAILABILITY",
    baseWeight: 15,
    halfLifeDays: 30,
    bucket: "FIRST_PARTY_DEMAND",
    sourceTypes: ["first_party", "manual"],
  },
  // Live: event sponsorship links derive this hit at score time. halfLife 14
  // is the v2 `event_after_date` value (engineer-pack intent-scoring-spec
  // .yaml demand.default_half_life_days; SCORING-V2-GAP.md "decay through
  // event date") — and decay only starts once the event has passed, because
  // the age is computed from max(detectedAt, eventDate) via
  // effectiveAgeDays below (`event_until_event_date: null`).
  ACT_EVENT_OR_SPONSOR_ANNOUNCEMENT: {
    code: "ACT_EVENT_OR_SPONSOR_ANNOUNCEMENT",
    baseWeight: 10,
    halfLifeDays: 14,
    bucket: "PUBLIC_TRIGGER",
    sourceTypes: ["public"],
  },
  ACT_HIGH_VALUE_SITE_ACTIVITY: {
    code: "ACT_HIGH_VALUE_SITE_ACTIVITY",
    baseWeight: 6,
    halfLifeDays: 14,
    bucket: "FIRST_PARTY_DEMAND",
    sourceTypes: ["first_party"],
  },

  // --- needs-a-crm (findThem vertical: businesses that need a CRM) ---
  // Additive to this catalog; the education codes above are untouched. Mapped
  // from the `needs-a-crm` pack's signalDefs.key via SIGNAL_KEY_TO_CODE below.
  // Same three-bucket model as every other vertical: an active public ask or a
  // stated switch/pain is first-party demand; hiring a revenue-ops function is
  // a public trigger; a detected CRM-absence on the prospect's own site is weak,
  // slow-decaying, unverified-origin evidence (LICENSED_ACCOUNT_INTENT bucket).
  CRM_PUBLIC_ASK: {
    code: "CRM_PUBLIC_ASK",
    baseWeight: 15,
    halfLifeDays: 30,
    bucket: "FIRST_PARTY_DEMAND",
    sourceTypes: ["first_party", "public"],
  },
  CRM_SWITCH_INTENT: {
    code: "CRM_SWITCH_INTENT",
    baseWeight: 15,
    halfLifeDays: 30,
    bucket: "FIRST_PARTY_DEMAND",
    sourceTypes: ["first_party", "public"],
  },
  CRM_SPREADSHEET_PAIN: {
    code: "CRM_SPREADSHEET_PAIN",
    baseWeight: 12,
    halfLifeDays: 30,
    bucket: "FIRST_PARTY_DEMAND",
    sourceTypes: ["first_party", "public"],
  },
  CRM_REVOPS_HIRING: {
    code: "CRM_REVOPS_HIRING",
    baseWeight: 12,
    halfLifeDays: 45,
    bucket: "PUBLIC_TRIGGER",
    sourceTypes: ["public"],
  },
  CRM_ABSENCE: {
    code: "CRM_ABSENCE",
    baseWeight: 6,
    halfLifeDays: 120,
    bucket: "LICENSED_ACCOUNT_INTENT",
    sourceTypes: ["first_party"],
  },

  /** Fallback for any signalDefs.key with no explicit mapping (including
   * future keys added to a pack). Deliberately low weight/short half-life
   * so an unmapped signal never dominates a score. Bucketed under
   * LICENSED_ACCOUNT_INTENT (rather than FIRST_PARTY_DEMAND or
   * PUBLIC_TRIGGER) because those two buckets are reserved for evidence
   * whose provenance (first-party site activity vs. a public trigger) is
   * actually known; an unmapped/generic signal's provenance is not, so it
   * is treated like third-party/licensed intent data — present, but of
   * unverified origin. */
  GENERIC_LOW_SIGNAL: {
    code: "GENERIC_LOW_SIGNAL",
    baseWeight: 3,
    halfLifeDays: 14,
    bucket: "LICENSED_ACCOUNT_INTENT",
    sourceTypes: ["first_party"],
  },
};

/** Maps this tenant's existing `signalDefs.key` values (from
 * src/db/seed/packs/esports-simracing.json) onto the education signal
 * catalog above. Business-judgment mapping (documented for the Wave 3
 * report):
 *  - sim_racing, simulators_owned -> EDU_QUOTE_OR_CONSULT (strongest,
 *    most product-specific first-party evidence)
 *  - grants_funding -> EDU_BOARD_BUDGET_PROCUREMENT (literal budget/
 *    procurement match)
 *  - esports_program, league_membership -> EDU_PROGRAM_LAUNCH_OR_JOB
 *    (evidence of an active program)
 *  - ea_titles, stem_cte -> EDU_HIGH_VALUE_SITE_ACTIVITY (adjacent/weaker
 *    engagement mentions)
 * Any other key (including nil_mention, and any future pack key) falls
 * through to GENERIC_LOW_SIGNAL via the lookup function below — a
 * Record + fallback, not a switch, so new keys degrade gracefully instead
 * of throwing. */
export const SIGNAL_KEY_TO_CODE: Record<string, string> = {
  sim_racing: "EDU_QUOTE_OR_CONSULT",
  simulators_owned: "EDU_QUOTE_OR_CONSULT",
  grants_funding: "EDU_BOARD_BUDGET_PROCUREMENT",
  esports_program: "EDU_PROGRAM_LAUNCH_OR_JOB",
  league_membership: "EDU_PROGRAM_LAUNCH_OR_JOB",
  ea_titles: "EDU_HIGH_VALUE_SITE_ACTIVITY",
  stem_cte: "EDU_HIGH_VALUE_SITE_ACTIVITY",

  // needs-a-crm pack (findThem). Keys come from
  // src/db/seed/packs/needs-a-crm.json.
  crm_public_ask: "CRM_PUBLIC_ASK",
  crm_switching: "CRM_SWITCH_INTENT",
  spreadsheet_pain: "CRM_SPREADSHEET_PAIN",
  revops_hiring: "CRM_REVOPS_HIRING",
  crm_absence: "CRM_ABSENCE",

  // Synthetic key — never exists in signal_defs. Produced only by
  // buildEventDemandHit (src/scoring/event-signals.ts) from live
  // event_sponsors ⋈ race_events rows at score time.
  event_sponsorship: "ACT_EVENT_OR_SPONSOR_ANNOUNCEMENT",
};

export function codeForSignalKey(key: string): string {
  return SIGNAL_KEY_TO_CODE[key] ?? "GENERIC_LOW_SIGNAL";
}

/** base_weight * exp(-ln(2) * age_days / half_life_days) — verbatim from
 * the yaml's demand.rule.decay formula. */
export function decayWeight(baseWeight: number, halfLifeDays: number, ageDays: number): number {
  return baseWeight * Math.exp((-Math.LN2 * ageDays) / halfLifeDays);
}

export const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Age used for decay: days since max(detectedAt, eventDate). This is the
 * v2 spec's "no decay while the event is upcoming" rule
 * (`event_until_event_date: null` — decay clock starts on the event's last
 * day, then runs at the code's halfLifeDays). Hits with no eventDate age
 * from detectedAt exactly as before. */
export function effectiveAgeDays(
  detectedAt: Date,
  eventDate: Date | null | undefined,
  now: Date,
): number {
  const anchor = Math.max(detectedAt.getTime(), eventDate?.getTime() ?? detectedAt.getTime());
  return Math.max(0, (now.getTime() - anchor) / MS_PER_DAY);
}

export const ENGAGEMENT_WEIGHTS = {
  meeting_held: 15,
  meeting_booked: 12,
  explicit_positive_reply: 12,
  quote_or_configuration_submission: 12,
  requested_follow_up: 8,
  human_neutral_reply: 3,
  verified_human_click: 1,
  open: 0,
  suspected_machine_click: 0,
} as const;

export const RELATIONSHIP_WEIGHTS = {
  trusted_referral: 10,
  existing_customer_or_partner: 8,
  in_person_event_conversation: 6,
  known_champion: 6,
  prior_closed_lost_with_future_date: 3,
} as const;

export const RISK_DEDUCTIONS = {
  stale_employment: 15,
  uncertain_entity_match: 20,
  low_evidence_confidence: 10,
  repeated_no_response_after_approved_cadence: 10,
  poor_fit_manual_feedback: 25,
} as const;

// Re-exported so callers of this module never need a second import from
// @/db/schema just for the feedback verdict type.
export type { ScoreFeedbackVerdict };

export interface ComponentReason {
  code: string;
  label: string;
  points: number;
}

export interface ComponentBreakdown {
  fit: { total: number; max: 40; reasons: ComponentReason[] };
  demand: { total: number; max: 35; reasons: ComponentReason[] };
  engagement: { total: number; max: 15; reasons: ComponentReason[] };
  relationship: { total: number; max: 10; reasons: ComponentReason[] };
  /** total = magnitude of total deduction (a positive number). */
  risk: { total: number; reasons: ComponentReason[] };
}

export interface Explanation {
  score: number;
  score_version: string;
  calculated_at: string;
  eligible: boolean;
  tier: Tier;
  component_breakdown: ComponentBreakdown;
  top_positive_reasons: string[];
  top_negative_reasons: string[];
  evidence_ids: string[];
  observed_at: string | null;
  missing_data: string[];
  gates: { code: string; note: string }[];
}
