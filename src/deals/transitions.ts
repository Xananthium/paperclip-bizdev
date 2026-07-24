/** Pure deal-stage transition validation. No DB imports, no side effects.
 *
 * `DealStage` is declared locally (matching src/db/schema/deals.ts's `stage`
 * enum values exactly) rather than imported from the drizzle schema file,
 * to keep this module fully decoupled from the DB layer — it's testable
 * with zero setup and safe to import from contexts that never touch
 * Postgres. */
export type DealStage =
  | "target"
  | "qualified"
  | "discovery"
  | "stakeholder_map"
  | "program_design"
  | "budget_procurement"
  | "proposal_pilot"
  | "contract_review"
  | "closed_won"
  | "closed_lost";

/** Ordered pipeline stages, same order as the schema enum. */
export const DEAL_STAGES: readonly DealStage[] = [
  "target",
  "qualified",
  "discovery",
  "stakeholder_map",
  "program_design",
  "budget_procurement",
  "proposal_pilot",
  "contract_review",
  "closed_won",
  "closed_lost",
];

/** Minimal shape `validateStageMove` needs from a deal — deliberately a
 * subset of the full `deals` row so callers can pass a partial/candidate
 * object (current fields merged with a proposed patch) without pulling in
 * the whole schema type. */
export interface DealStageCheckInput {
  stage: string;
  dealValueCents: number;
  primaryContactId: string | null;
  lossReason: string | null;
}

interface StageRequirement {
  field: keyof DealStageCheckInput;
  /** Human-readable description of what's missing, used verbatim in the
   * `missing` array returned by `validateStageMove`. */
  label: string;
  check: (value: DealStageCheckInput[keyof DealStageCheckInput]) => boolean;
}

const hasPositiveValue = (value: DealStageCheckInput[keyof DealStageCheckInput]): boolean =>
  typeof value === "number" && value > 0;

const isPresent = (value: DealStageCheckInput[keyof DealStageCheckInput]): boolean =>
  value !== null && value !== undefined && value !== "";

/** Data-driven gate: for each stage a candidate move can land on, the list
 * of requirements that must hold. Stages absent from this map (or mapped to
 * an empty array) have no gate — any move into them is unconditionally
 * allowed. Kept as a plain object literal so new gates are a one-line
 * addition, easy to tune without touching `validateStageMove` itself. */
const STAGE_REQUIREMENTS: Partial<Record<DealStage, StageRequirement[]>> = {
  proposal_pilot: [
    { field: "dealValueCents", label: "deal value greater than $0", check: hasPositiveValue },
    { field: "primaryContactId", label: "a primary contact", check: isPresent },
  ],
  contract_review: [
    { field: "dealValueCents", label: "deal value greater than $0", check: hasPositiveValue },
    { field: "primaryContactId", label: "a primary contact", check: isPresent },
  ],
  closed_won: [
    { field: "dealValueCents", label: "deal value greater than $0", check: hasPositiveValue },
  ],
  closed_lost: [
    { field: "lossReason", label: "a loss reason", check: isPresent },
  ],
};

export type StageMoveResult = { ok: true } | { ok: false; missing: string[] };

/** Validates a proposed move to `toStage` for a deal in its current state.
 *
 * - `closed_won` is terminal: once a deal is there, ANY further move
 *   (including re-entering `closed_won`) is rejected.
 * - Stages with an entry in `STAGE_REQUIREMENTS` require all of that
 *   entry's fields to satisfy their check against `deal`'s current values.
 * - All other stages have no gate.
 */
export function validateStageMove(
  deal: DealStageCheckInput,
  toStage: DealStage,
): StageMoveResult {
  if (deal.stage === "closed_won") {
    return { ok: false, missing: ["closed_won is terminal — no further stage moves are allowed"] };
  }

  const requirements = STAGE_REQUIREMENTS[toStage];
  if (!requirements || requirements.length === 0) {
    return { ok: true };
  }

  const missing = requirements
    .filter((requirement) => !requirement.check(deal[requirement.field]))
    .map((requirement) => requirement.label);

  return missing.length > 0 ? { ok: false, missing } : { ok: true };
}
