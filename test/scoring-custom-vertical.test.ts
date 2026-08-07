/** A customer's own vertical: signals carry pack-driven scoring metadata
 * (bucket/weight/halfLifeDays/readiness) instead of relying on the hardcoded
 * catalog. These tests prove those drive the score, and that a signal with NO
 * metadata still falls back to the catalog — so the live esports pack (whose
 * signal defs carry null bucket/halfLife/readiness) scores exactly as before.
 * Ported from findthem. */
import { describe, expect, it } from "vitest";
import { computeScore, type DemandSignalHit, type ScoreInputs } from "@/scoring/engine";

function baseInputs(overrides: Partial<ScoreInputs> = {}): ScoreInputs {
  return {
    now: new Date("2026-07-24T00:00:00.000Z"),
    fit: {
      schoolType: "company",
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

function hit(overrides: Partial<DemandSignalHit> = {}): DemandSignalHit {
  return {
    id: "sig-1",
    signalKey: "storm_damage_leads",
    label: "Storm damage in the area",
    matchedText: "hail storm rolled through last week",
    sourceUrl: "https://example.com/news",
    detectedAt: new Date("2026-07-24T00:00:00.000Z"),
    ...overrides,
  };
}

function readinessPts(r: ReturnType<typeof computeScore>): number {
  return r.component_breakdown.fit.reasons.find((x) => x.code === "FIT_READINESS")?.points ?? 0;
}

describe("custom-vertical pack-driven scoring", () => {
  it("a Strong signal scores as first-party demand (weight 15) + full readiness", () => {
    const r = computeScore(
      baseInputs({
        demandHits: [
          hit({ bucket: "FIRST_PARTY_DEMAND", weight: 15, halfLifeDays: 30, readiness: "full" }),
        ],
      }),
    );
    expect(r.component_breakdown.demand.total).toBeGreaterThanOrEqual(14.9);
    expect(r.component_breakdown.demand.reasons.some((x) => x.code === "STORM_DAMAGE_LEADS")).toBe(true);
    expect(readinessPts(r)).toBe(10);
  });

  it("a Trigger signal is a public trigger (weight 12) + partial readiness", () => {
    const r = computeScore(
      baseInputs({
        demandHits: [
          hit({ signalKey: "just_funded", bucket: "PUBLIC_TRIGGER", weight: 12, halfLifeDays: 45, readiness: "partial" }),
        ],
      }),
    );
    expect(r.component_breakdown.demand.total).toBeGreaterThanOrEqual(11.9);
    expect(readinessPts(r)).toBe(5);
  });

  it("a Weak signal contributes little and no readiness", () => {
    const r = computeScore(
      baseInputs({
        demandHits: [
          hit({ signalKey: "weak_hint", bucket: "LICENSED_ACCOUNT_INTENT", weight: 5, halfLifeDays: 21, readiness: null }),
        ],
      }),
    );
    expect(r.component_breakdown.demand.total).toBeGreaterThan(0);
    expect(r.component_breakdown.demand.total).toBeLessThan(6);
    expect(readinessPts(r)).toBe(0);
  });

  it("respects the bucket cap even if a custom weight is huge", () => {
    const r = computeScore(
      baseInputs({
        demandHits: [
          hit({ bucket: "FIRST_PARTY_DEMAND", weight: 999, halfLifeDays: 30, readiness: null }),
        ],
      }),
    );
    // FIRST_PARTY_DEMAND bucket cap is 15 — a runaway weight can't blow past it.
    expect(r.component_breakdown.demand.total).toBeLessThanOrEqual(15);
  });
});

describe("catalog fallback (no pack metadata) is unchanged — the esports no-op", () => {
  it("a known catalog key with null bucket still scores via the catalog", () => {
    // crm_switching -> CRM_SWITCH_INTENT -> first-party + full readiness.
    const r = computeScore(
      baseInputs({
        demandHits: [hit({ signalKey: "crm_switching", bucket: null, weight: null, halfLifeDays: null, readiness: null })],
      }),
    );
    expect(readinessPts(r)).toBe(10);
    expect(r.component_breakdown.demand.reasons.some((x) => x.code === "CRM_SWITCH_INTENT")).toBe(true);
  });

  it("an esports signal with null metadata scores identically to a bare hit", () => {
    const bare = computeScore(baseInputs({ demandHits: [hit({ signalKey: "esports_program" })] }));
    const withNulls = computeScore(
      baseInputs({
        demandHits: [
          hit({ signalKey: "esports_program", bucket: null, weight: 0, halfLifeDays: null, readiness: null }),
        ],
      }),
    );
    expect(withNulls.score).toBe(bare.score);
    expect(withNulls.component_breakdown.demand).toEqual(bare.component_breakdown.demand);
  });

  it("an unknown key with no metadata falls to GENERIC_LOW_SIGNAL", () => {
    const r = computeScore(
      baseInputs({ demandHits: [hit({ signalKey: "totally_unknown_key" })] }),
    );
    expect(r.component_breakdown.demand.total).toBeGreaterThan(0);
    expect(r.component_breakdown.demand.total).toBeLessThan(4); // baseWeight 3
    expect(readinessPts(r)).toBe(0);
  });
});
