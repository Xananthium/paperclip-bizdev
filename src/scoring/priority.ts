/** Outreach-priority routing (blueprint §7.3) — a DERIVED 0–32 view over the
 * 0–100 engine, never a second scoring system. Eight axes scored 0–4 from
 * the engine's own explanation + detected evidence, minus subtractors, then
 * routed against the pack's governance thresholds:
 *
 *   priority (default ≥24) → tailored hypothesis + human-reviewed enrollment
 *   warm_learning (≥17)    → research gaps / warm learning conversation
 *   nurture_trigger_only   → (≥10) trigger-based nurture, no cadence
 *   no_outbound            → below 10
 *
 * An opt-out/suppression is a hard stop regardless of the number — callers
 * must check suppression BEFORE consulting the route (sequenceShouldStop and
 * the send gate both do). Packs without config.governance get no routing:
 * routeFor returns null and nothing changes for existing verticals. */
import type { Explanation } from "./spec";
import type { DetectedSignal, PackLane } from "@/pipeline/steps/shared";

export interface GovernanceConfig {
  routingThresholds?: { min: number; route: PriorityRoute }[];
  /** Opt-in for the §7.4 minimum-research gate at step-1 draft time. */
  minResearchGate?: boolean;
  disqualifiers?: string[];
}

export type PriorityRoute =
  | "priority"
  | "warm_learning"
  | "nurture_trigger_only"
  | "no_outbound";

const DEFAULT_THRESHOLDS: { min: number; route: PriorityRoute }[] = [
  { min: 24, route: "priority" },
  { min: 17, route: "warm_learning" },
  { min: 10, route: "nurture_trigger_only" },
  { min: 0, route: "no_outbound" },
];

export function governanceOf(packConfig: unknown): GovernanceConfig | null {
  return (
    (packConfig as { governance?: GovernanceConfig } | null)?.governance ?? null
  );
}

export interface PriorityInput {
  explanation: Explanation | null;
  detected: DetectedSignal[];
  lane: PackLane | null;
  /** Contact title present / role-relevant inbox verified. */
  roleVerified: boolean;
  /** Signals already filtered by signalVisible(); pass invalidated/expired
   * count separately if the caller wants the stale subtractor. */
  staleEvidenceCount?: number;
  disqualified?: boolean;
  now?: Date;
}

export interface PriorityResult {
  total: number;
  axes: Record<string, number>;
  subtractors: Record<string, number>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function scale(value: number, max: number): number {
  if (max <= 0) return 0;
  return Math.max(0, Math.min(4, Math.round((value / max) * 4)));
}

function freshestAgeDays(detected: DetectedSignal[], now: Date): number | null {
  if (detected.length === 0) return null;
  const newest = Math.max(...detected.map((d) => new Date(d.detectedAt).getTime()));
  return Math.max(0, (now.getTime() - newest) / DAY_MS);
}

/** Deterministic and explainable: every axis names the engine component or
 * evidence property it came from. */
export function computePriority(input: PriorityInput): PriorityResult {
  const now = input.now ?? new Date();
  const cb = input.explanation?.component_breakdown;
  const age = freshestAgeDays(input.detected, now);

  const axes: Record<string, number> = {
    // 1. problem/ownership evidence — the demand component.
    problem_evidence: scale(cb?.demand.total ?? 0, 35),
    // 2. strategic alignment — a matched lane, better if high-priority.
    strategic_alignment: input.lane ? ((input.lane.priority ?? 9) <= 2 ? 4 : 3) : 0,
    // 3. timing/change signal — fast-decay evidence seen in the last 30 days.
    timing_signal:
      age !== null && age <= 30 ? (age <= 7 ? 4 : age <= 14 ? 3 : 2) : 0,
    // 4. role relevance — verified decision-role contact.
    role_relevance: input.roleVerified ? 4 : 0,
    // 5. technical fit — the fit component.
    technical_fit: scale(cb?.fit.total ?? 0, 40),
    // 6. evidence quality/freshness — count and age of visible evidence.
    evidence_quality:
      input.detected.length >= 2 && age !== null && age <= 90
        ? Math.min(4, input.detected.length)
        : input.detected.length > 0
          ? 1
          : 0,
    // 7. access/relationship strength — engagement + relationship components.
    relationship: scale(
      (cb?.engagement.total ?? 0) + (cb?.relationship.total ?? 0),
      25,
    ),
    // 8. ability to benefit and implement — eligibility + no blocking gates.
    ability_to_implement: input.explanation
      ? input.explanation.eligible && input.explanation.gates.length === 0
        ? 4
        : 2
      : 0,
  };

  const subtractors: Record<string, number> = {
    known_disqualifier: input.disqualified ? 4 : 0,
    stale_conflicting_evidence: Math.min(4, input.staleEvidenceCount ?? 0),
    // risk deductions the engine already found (feedback verdicts etc.).
    engine_risk: Math.min(4, Math.round((cb?.risk.total ?? 0) / 10)),
  };

  const total = Math.max(
    0,
    Object.values(axes).reduce((a, b) => a + b, 0) -
      Object.values(subtractors).reduce((a, b) => a + b, 0),
  );
  return { total, axes, subtractors };
}

/** Route for a total under the pack's thresholds. Null when the pack has no
 * governance config — routing is opt-in per vertical. */
export function routeFor(
  governance: GovernanceConfig | null,
  total: number,
): PriorityRoute | null {
  if (!governance) return null;
  const thresholds = governance.routingThresholds?.length
    ? [...governance.routingThresholds].sort((a, b) => b.min - a.min)
    : DEFAULT_THRESHOLDS;
  for (const t of thresholds) {
    if (total >= t.min) return t.route;
  }
  return "no_outbound";
}

/** §7.4 minimum research gate before any step-1 enrollment — a deterministic
 * checklist, not a model judgment. Returns the missing items (empty = pass).
 * Only enforced when the pack opts in via governance.minResearchGate. */
export function researchGateMissing(input: {
  detected: DetectedSignal[];
  roleVerified: boolean;
  lane: PackLane | null;
  hasProductTruth: boolean;
}): string[] {
  const missing: string[] = [];
  if (input.detected.length < 2) missing.push("two_current_facts");
  if (!input.roleVerified) missing.push("verified_role_contact");
  if (!input.detected.some((d) => d.evidencePhrase || d.matchedText.trim()))
    missing.push("consequential_observation");
  if (!input.lane?.hypothesis) missing.push("relevance_hypothesis");
  if (!input.lane?.reasonsWrong) missing.push("hypothesis_counterargument");
  if (!input.hasProductTruth) missing.push("current_claim_versions");
  return missing;
}
