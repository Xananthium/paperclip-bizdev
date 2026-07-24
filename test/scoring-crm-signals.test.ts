import { describe, expect, it } from "vitest";
import { computeScore, type DemandSignalHit, type ScoreInputs } from "@/scoring/engine";
import { DEMAND_SIGNAL_CATALOG, codeForSignalKey } from "@/scoring/spec";

/** Mirror of the helper in scoring-engine.test.ts — "nothing on file"
 * defaults so each test overrides only what it exercises. schoolType is
 * irrelevant to demand/readiness, so the education default is fine even when
 * the account is a business. */
function baseInputs(overrides: Partial<ScoreInputs> = {}): ScoreInputs {
  return {
    now: new Date("2026-07-23T00:00:00.000Z"),
    fit: {
      schoolType: "high_school",
      schoolState: "TX",
      territoryStates: undefined,
      contactsTotal: 0,
      contactsWithDecisionTitle: 0,
    },
    demandHits: [],
    engagement: { replies: [] },
    relationship: { wonDeal: null, futureClosedLostDeal: null },
    risk: { latestFeedback: null, staleOutreachNoReply: false, onlyInferredContacts: false },
    eligibility: { suppressed: false, onlyInvalidEmailContacts: false, hasActiveDuplicateDeal: false },
    ...overrides,
  };
}

function demandHit(overrides: Partial<DemandSignalHit> = {}): DemandSignalHit {
  return {
    id: "sig-1",
    signalKey: "crm_public_ask",
    label: "Publicly asking for a CRM recommendation",
    matchedText: "what CRM should I use for my agency?",
    sourceUrl: "https://reddit.com/r/smallbusiness/x",
    detectedAt: new Date("2026-07-23T00:00:00.000Z"),
    ...overrides,
  };
}

function fitReadinessPoints(result: ReturnType<typeof computeScore>): number {
  return result.component_breakdown.fit.reasons.find((r) => r.code === "FIT_READINESS")?.points ?? 0;
}

describe("needs-a-crm signal key mapping", () => {
  it("maps each pack key to its intended catalog code", () => {
    expect(codeForSignalKey("crm_public_ask")).toBe("CRM_PUBLIC_ASK");
    expect(codeForSignalKey("crm_switching")).toBe("CRM_SWITCH_INTENT");
    expect(codeForSignalKey("spreadsheet_pain")).toBe("CRM_SPREADSHEET_PAIN");
    expect(codeForSignalKey("revops_hiring")).toBe("CRM_REVOPS_HIRING");
    expect(codeForSignalKey("crm_absence")).toBe("CRM_ABSENCE");
  });

  it("places each CRM code in the correct demand bucket", () => {
    expect(DEMAND_SIGNAL_CATALOG.CRM_PUBLIC_ASK.bucket).toBe("FIRST_PARTY_DEMAND");
    expect(DEMAND_SIGNAL_CATALOG.CRM_SWITCH_INTENT.bucket).toBe("FIRST_PARTY_DEMAND");
    expect(DEMAND_SIGNAL_CATALOG.CRM_SPREADSHEET_PAIN.bucket).toBe("FIRST_PARTY_DEMAND");
    expect(DEMAND_SIGNAL_CATALOG.CRM_REVOPS_HIRING.bucket).toBe("PUBLIC_TRIGGER");
    expect(DEMAND_SIGNAL_CATALOG.CRM_ABSENCE.bucket).toBe("LICENSED_ACCOUNT_INTENT");
  });

  it("degrades an unknown CRM-ish key to the generic low signal (never throws)", () => {
    expect(codeForSignalKey("crm_some_future_key")).toBe("GENERIC_LOW_SIGNAL");
  });
});

describe("needs-a-crm scoring behaviour", () => {
  it("scores a public CRM ask as first-party demand with no readiness credit", () => {
    const result = computeScore(baseInputs({ demandHits: [demandHit({ signalKey: "crm_public_ask" })] }));
    expect(result.component_breakdown.demand.total).toBeGreaterThan(0);
    expect(result.component_breakdown.demand.reasons.some((r) => r.code === "CRM_PUBLIC_ASK")).toBe(true);
    // A public ask is demand, not procurement/program readiness.
    expect(fitReadinessPoints(result)).toBe(0);
  });

  it("treats an active CRM switch as full procurement readiness (10)", () => {
    const result = computeScore(baseInputs({ demandHits: [demandHit({ signalKey: "crm_switching" })] }));
    expect(fitReadinessPoints(result)).toBe(10);
  });

  it("treats RevOps hiring as partial readiness (5) and a public trigger", () => {
    const result = computeScore(baseInputs({ demandHits: [demandHit({ signalKey: "revops_hiring" })] }));
    expect(fitReadinessPoints(result)).toBe(5);
    expect(result.component_breakdown.demand.reasons.some((r) => r.code === "CRM_REVOPS_HIRING")).toBe(true);
  });

  it("gives CRM-absence a small, slow-decaying licensed-intent contribution", () => {
    const result = computeScore(baseInputs({ demandHits: [demandHit({ signalKey: "crm_absence" })] }));
    expect(result.component_breakdown.demand.reasons.some((r) => r.code === "CRM_ABSENCE")).toBe(true);
    expect(fitReadinessPoints(result)).toBe(0);
  });
});

describe("education scoring is unchanged by the CRM additions (regression)", () => {
  it("still maps education keys to their EDU codes", () => {
    expect(codeForSignalKey("grants_funding")).toBe("EDU_BOARD_BUDGET_PROCUREMENT");
    expect(codeForSignalKey("esports_program")).toBe("EDU_PROGRAM_LAUNCH_OR_JOB");
    expect(codeForSignalKey("sim_racing")).toBe("EDU_QUOTE_OR_CONSULT");
  });

  it("still awards full readiness for a procurement hit and partial for a program hit", () => {
    const procurement = computeScore(
      baseInputs({ demandHits: [demandHit({ signalKey: "grants_funding", label: "Grants/funding" })] }),
    );
    expect(fitReadinessPoints(procurement)).toBe(10);

    const program = computeScore(
      baseInputs({ demandHits: [demandHit({ signalKey: "esports_program", label: "Esports program" })] }),
    );
    expect(fitReadinessPoints(program)).toBe(5);
  });
});
