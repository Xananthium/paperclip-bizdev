/**
 * Buyer-Intent Engine v2 — dependency-free reference math.
 *
 * This is the executable interpretation of intent-scoring-spec.yaml, not a
 * production service. Production code must use decimal/rounding conventions,
 * immutable versions, policy gates, provenance, and point-in-time features.
 */

export type Motion = "education" | "equipment" | "activation" | "unknown";
export type Eligibility = "eligible" | "review" | "quarantine" | "ineligible";
export type IntentCategory =
  | "explicit_hand_raise"
  | "first_party_high_intent"
  | "public_buying_trigger"
  | "licensed_account_intent";
export type Queue =
  | "P1"
  | "P2"
  | "P3"
  | "monitor"
  | "steward_review"
  | "existing_owner"
  | "customer_workflow"
  | "blocked";

export const SCORE_VERSION = "2026-07-28.v2";

export const CATEGORY_CAPS: Record<IntentCategory, number> = {
  explicit_hand_raise: 45,
  first_party_high_intent: 25,
  public_buying_trigger: 20,
  licensed_account_intent: 10,
};

export interface EvidenceContribution {
  category: IntentCategory;
  baseWeight: number;
  normalizedValue: number;
  ageDays: number;
  halfLifeDays: number;
  sourceReliability: number;
  identityConfidence: number;
  topicSpecificity: number;
  novelty: number;
}

export interface ConfidenceInput {
  identityQuality: number;
  sourceQuality: number;
  freshnessQuality: number;
  completenessQuality: number;
  onlyOneBroadLicensedSignal?: boolean;
  hasEvidenceLinkOrSourceRecord?: boolean;
  conflictingAccountResolution?: boolean;
  authenticatedExplicitHandRaise?: boolean;
  conflictBotOrPolicyRisk?: boolean;
}

export interface PriorityInput {
  fitScore: number;
  intentStrength: number;
  engagementScore: number;
  relationshipScore: number;
  operationalPenalties?: number;
}

export interface QueueInput {
  priorityScore: number;
  intentConfidence: number;
  eligibility: Eligibility;
  qualifiedExplicitHandRaise?: boolean;
  duplicateActiveOpportunity?: boolean;
  activeCustomerSupport?: boolean;
}

export function clamp(value: number, minimum = 0, maximum = 100): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function roundScore(value: number): number {
  return Math.round(clamp(value));
}

export function exponentialDecay(ageDays: number, halfLifeDays: number): number {
  if (!Number.isFinite(ageDays) || ageDays < 0) {
    throw new Error("ageDays must be a finite non-negative number");
  }
  if (!Number.isFinite(halfLifeDays) || halfLifeDays <= 0) {
    throw new Error("halfLifeDays must be a finite positive number");
  }
  return Math.exp((-Math.LN2 * ageDays) / halfLifeDays);
}

export function rawEvidenceContribution(item: EvidenceContribution): number {
  const unitFields = [
    item.normalizedValue,
    item.sourceReliability,
    item.identityConfidence,
    item.topicSpecificity,
    item.novelty,
  ];
  if (unitFields.some((value) => value < 0 || value > 1 || !Number.isFinite(value))) {
    throw new Error("Evidence multipliers must be finite values between 0 and 1");
  }
  if (item.baseWeight < 0 || !Number.isFinite(item.baseWeight)) {
    throw new Error("baseWeight must be a finite non-negative number");
  }
  return (
    item.baseWeight *
    item.normalizedValue *
    exponentialDecay(item.ageDays, item.halfLifeDays) *
    item.sourceReliability *
    item.identityConfidence *
    item.topicSpecificity *
    item.novelty
  );
}

export function saturatedCategoryPoints(rawSum: number, cap: number): number {
  if (rawSum <= 0) return 0;
  if (cap <= 0) throw new Error("cap must be positive");
  return cap * (1 - Math.exp(-rawSum / cap));
}

export function scoreIntentFromRawSums(
  rawSums: Record<IntentCategory, number>,
): { intentStrength: number; categoryPoints: Record<IntentCategory, number> } {
  const categoryPoints = Object.fromEntries(
    (Object.keys(CATEGORY_CAPS) as IntentCategory[]).map((category) => [
      category,
      saturatedCategoryPoints(rawSums[category] ?? 0, CATEGORY_CAPS[category]),
    ]),
  ) as Record<IntentCategory, number>;

  return {
    intentStrength: roundScore(
      Object.values(categoryPoints).reduce((sum, value) => sum + value, 0),
    ),
    categoryPoints,
  };
}

export function scoreIntent(
  evidence: readonly EvidenceContribution[],
): { intentStrength: number; categoryPoints: Record<IntentCategory, number> } {
  const rawSums: Record<IntentCategory, number> = {
    explicit_hand_raise: 0,
    first_party_high_intent: 0,
    public_buying_trigger: 0,
    licensed_account_intent: 0,
  };
  for (const item of evidence) {
    rawSums[item.category] += rawEvidenceContribution(item);
  }
  return scoreIntentFromRawSums(rawSums);
}

export function scoreConfidence(input: ConfidenceInput): number {
  const components = [
    input.identityQuality,
    input.sourceQuality,
    input.freshnessQuality,
    input.completenessQuality,
  ];
  if (components.some((value) => value < 0 || value > 100 || !Number.isFinite(value))) {
    throw new Error("Confidence components must be finite values between 0 and 100");
  }

  if (input.conflictingAccountResolution) return 0;

  // Integer percentage weights avoid binary edge cases at x.5 boundaries.
  let value =
    (40 * input.identityQuality +
      25 * input.sourceQuality +
      20 * input.freshnessQuality +
      15 * input.completenessQuality) /
    100;

  if (input.identityQuality < 40) value = Math.min(value, 49);
  if (input.onlyOneBroadLicensedSignal) value = Math.min(value, 45);
  if (input.hasEvidenceLinkOrSourceRecord === false) value = Math.min(value, 25);
  if (input.authenticatedExplicitHandRaise && !input.conflictBotOrPolicyRisk) {
    value = Math.max(value, 80);
  }

  return roundScore(value);
}

export function scorePriority(input: PriorityInput): number {
  const penalties = Math.max(0, input.operationalPenalties ?? 0);
  return roundScore(
    (35 * clamp(input.fitScore) +
      45 * clamp(input.intentStrength) +
      15 * clamp(input.engagementScore) +
      5 * clamp(input.relationshipScore)) /
      100 -
      penalties,
  );
}

export function selectQueue(input: QueueInput): Queue {
  if (input.eligibility === "ineligible" || input.eligibility === "quarantine") {
    return "blocked";
  }
  if (input.duplicateActiveOpportunity) return "existing_owner";
  if (input.activeCustomerSupport) return "customer_workflow";
  if (input.eligibility === "review") return "steward_review";
  if (input.qualifiedExplicitHandRaise) return "P1";
  if (input.priorityScore >= 75 && input.intentConfidence >= 60) return "P1";
  if (input.priorityScore >= 50 && input.intentConfidence >= 50) return "P2";
  if (input.priorityScore >= 35) return "P3";
  return "monitor";
}

export function assertGoldenCase(
  actual: { intentStrength: number; confidence: number; priority: number; queue: Queue },
  expected: { intentStrength: number; confidence: number; priority: number; queue: Queue },
): void {
  for (const key of ["intentStrength", "confidence", "priority", "queue"] as const) {
    if (actual[key] !== expected[key]) {
      throw new Error(`Golden case mismatch for ${key}: ${actual[key]} != ${expected[key]}`);
    }
  }
}
