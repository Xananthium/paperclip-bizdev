import { describe, expect, it } from "vitest";
import { computeScore, type DemandSignalHit, type ScoreInputs } from "@/scoring/engine";
import { clampScore, decayWeight, tierForScore } from "@/scoring/spec";

/** Sensible "nothing on file" defaults — every test overrides only the
 * fields it cares about, keeping each test's intent visible. */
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
    eligibility: {
      suppressed: false,
      onlyInvalidEmailContacts: false,
      hasActiveDuplicateDeal: false,
    },
    ...overrides,
  };
}

function demandHit(overrides: Partial<DemandSignalHit> = {}): DemandSignalHit {
  return {
    id: "signal-1",
    signalKey: "sim_racing",
    label: "Sim racing mention",
    matchedText: "our sim racing rig",
    sourceUrl: "https://example.edu/esports",
    detectedAt: new Date("2026-07-23T00:00:00.000Z"),
    ...overrides,
  };
}

describe("clampScore", () => {
  it("clamps to [0, 100] even with extreme inputs", () => {
    expect(clampScore(-9999)).toBe(0);
    expect(clampScore(9999)).toBe(100);
    expect(clampScore(50)).toBe(50);
  });
});

describe("computeScore — overall score clamping", () => {
  it("never exceeds 100 even when every component is maxed", () => {
    const inputs = baseInputs({
      fit: {
        schoolType: "high_school",
        schoolState: "TX",
        territoryStates: undefined,
        contactsTotal: 3,
        contactsWithDecisionTitle: 2,
      },
      demandHits: [
        demandHit({ id: "s1", signalKey: "grants_funding" }), // EDU_BOARD_BUDGET_PROCUREMENT -> FIT_READINESS 10
        demandHit({ id: "s2", signalKey: "sim_racing" }),
        demandHit({ id: "s3", signalKey: "simulators_owned" }),
      ],
      engagement: {
        replies: Array.from({ length: 20 }, (_, i) => ({
          emailId: `email-${i}`,
          repliedAt: new Date("2026-07-23T00:00:00.000Z"),
        })),
      },
      relationship: { wonDeal: { id: "deal-1" }, futureClosedLostDeal: null },
    });
    const result = computeScore(inputs);
    expect(result.score).toBeLessThanOrEqual(100);
    expect(result.score).toBeGreaterThan(0);
  });

  it("never drops below 0 even when risk deductions vastly exceed positive components", () => {
    const inputs = baseInputs({
      fit: {
        schoolType: "library",
        schoolState: null,
        territoryStates: ["CA"], // schoolState null + restricted territory -> 0 geography
        contactsTotal: 0,
        contactsWithDecisionTitle: 0,
      },
      risk: {
        latestFeedback: { id: "fb-1", verdict: "wrong_account", createdAt: new Date("2026-07-23T00:00:00.000Z") },
        staleOutreachNoReply: true,
        onlyInferredContacts: true,
      },
    });
    const result = computeScore(inputs);
    expect(result.score).toBeGreaterThanOrEqual(0);
    expect(result.score).toBe(0);
  });
});

describe("computeScore — per-component caps", () => {
  it("fit never exceeds its stated max of 40 (and tops out at 30 in practice, since FIT_SIZE_BUDGET_PROXY is always honestly 0 — no enrollment/budget data source exists anywhere in this schema)", () => {
    const inputs = baseInputs({
      fit: {
        schoolType: "high_school",
        schoolState: "TX",
        territoryStates: undefined,
        contactsTotal: 5,
        contactsWithDecisionTitle: 5,
      },
      demandHits: [demandHit({ signalKey: "grants_funding" })],
    });
    const result = computeScore(inputs);
    expect(result.component_breakdown.fit.total).toBeLessThanOrEqual(40);
    // 10 (account type) + 5 (national geography) + 10 (procurement readiness) + 5 (decision-maker coverage).
    expect(result.component_breakdown.fit.total).toBe(30);
  });

  it("demand never exceeds its stated max of 35 even with many stacked signals", () => {
    // 50 distinct unmapped signal keys all fall back to GENERIC_LOW_SIGNAL,
    // all bucketed under LICENSED_ACCOUNT_INTENT (max 8) — many contributions
    // must still clamp the bucket (and therefore the whole component).
    const hits = Array.from({ length: 50 }, (_, i) =>
      demandHit({ id: `hit-${i}`, signalKey: `unmapped_key_${i}` }),
    );
    const inputs = baseInputs({ demandHits: hits });
    const result = computeScore(inputs);
    expect(result.component_breakdown.demand.total).toBeLessThanOrEqual(35);
    expect(result.component_breakdown.demand.total).toBeCloseTo(8, 5);
  });

  it("engagement never exceeds its stated max of 15 even with many replies", () => {
    const inputs = baseInputs({
      engagement: {
        replies: Array.from({ length: 100 }, (_, i) => ({
          emailId: `email-${i}`,
          repliedAt: new Date("2026-07-23T00:00:00.000Z"),
        })),
      },
    });
    const result = computeScore(inputs);
    expect(result.component_breakdown.engagement.total).toBeLessThanOrEqual(15);
    expect(result.component_breakdown.engagement.total).toBe(15);
  });

  it("relationship never exceeds its stated max of 10", () => {
    const inputs = baseInputs({
      relationship: { wonDeal: { id: "deal-1" }, futureClosedLostDeal: null },
    });
    const result = computeScore(inputs);
    expect(result.component_breakdown.relationship.total).toBeLessThanOrEqual(10);
    expect(result.component_breakdown.relationship.total).toBe(8);
  });
});

describe("decayWeight", () => {
  it("returns ~half of baseWeight when ageDays equals halfLifeDays", () => {
    expect(decayWeight(10, 30, 30)).toBeCloseTo(5, 5);
    expect(decayWeight(15, 45, 45)).toBeCloseTo(7.5, 5);
  });

  it("returns the full baseWeight at age 0", () => {
    expect(decayWeight(12, 45, 0)).toBeCloseTo(12, 10);
  });
});

describe("tierForScore boundaries", () => {
  it("54 -> P2, 55 -> P1", () => {
    expect(tierForScore(54)).toBe("P2");
    expect(tierForScore(55)).toBe("P1");
  });

  it("39 -> P3, 40 -> P2", () => {
    expect(tierForScore(39)).toBe("P3");
    expect(tierForScore(40)).toBe("P2");
  });

  it("24 -> monitor, 25 -> P3", () => {
    expect(tierForScore(24)).toBe("monitor");
    expect(tierForScore(25)).toBe("P3");
  });

  it("a strong cold lead can actually reach P1", () => {
    // Cold ceiling ≈ 30 reachable fit + 35 demand = 65 (threshold.ts) —
    // P1 must sit inside that range or the top tier routes nothing.
    expect(tierForScore(65)).toBe("P1");
  });
});

describe("computeScore — tenant weight overrides", () => {
  // sim_racing maps to EDU_QUOTE_OR_CONSULT (base 15, FIRST_PARTY bucket).
  const zeroAgeHit = () => [demandHit()];

  it("an override replaces the catalog base weight for that signal", () => {
    const without = computeScore(baseInputs({ demandHits: zeroAgeHit() }));
    const withOverride = computeScore(
      baseInputs({ demandHits: zeroAgeHit(), weightOverrides: { sim_racing: 8 } }),
    );
    const demandOf = (e: typeof without) =>
      e.component_breakdown.demand.reasons.reduce((sum, r) => sum + r.points, 0);
    expect(demandOf(without)).toBeCloseTo(15, 1);
    expect(demandOf(withOverride)).toBeCloseTo(8, 1);
  });

  it("bucket caps still clamp a runaway override", () => {
    const result = computeScore(
      baseInputs({ demandHits: zeroAgeHit(), weightOverrides: { sim_racing: 500 } }),
    );
    expect(result.component_breakdown.demand.total).toBeLessThanOrEqual(35);
  });

  it("ignores overrides for signals not present, and clamps negatives to zero", () => {
    const untouched = computeScore(
      baseInputs({ demandHits: zeroAgeHit(), weightOverrides: { unrelated_key: 99 } }),
    );
    expect(untouched.component_breakdown.demand.reasons[0].points).toBeCloseTo(15, 1);

    const negated = computeScore(
      baseInputs({ demandHits: zeroAgeHit(), weightOverrides: { sim_racing: -10 } }),
    );
    expect(negated.component_breakdown.demand.reasons[0].points).toBe(0);
  });
});

describe("computeScore — feedback verdicts (all live, not just wrong_account)", () => {
  const NOW = new Date("2026-07-23T00:00:00.000Z");
  const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
  const withFeedback = (verdict: string, createdAt: Date) =>
    computeScore(
      baseInputs({
        risk: {
          latestFeedback: { id: "fb-1", verdict: verdict as never, createdAt },
          staleOutreachNoReply: false,
          onlyInferredContacts: false,
        },
      }),
    );

  it("duplicate deducts 20, persistently", () => {
    expect(withFeedback("duplicate", daysAgo(300)).component_breakdown.risk.total).toBe(20);
  });

  it("wrong_timing snoozes 15 points and expires after 90 days", () => {
    expect(withFeedback("wrong_timing", daysAgo(10)).component_breakdown.risk.total).toBe(15);
    expect(withFeedback("wrong_timing", daysAgo(120)).component_breakdown.risk.total).toBe(0);
  });

  it("bad_evidence is a 60-day trust haircut of 10", () => {
    expect(withFeedback("bad_evidence", daysAgo(10)).component_breakdown.risk.total).toBe(10);
    expect(withFeedback("bad_evidence", daysAgo(90)).component_breakdown.risk.total).toBe(0);
  });

  it("useful deducts nothing", () => {
    expect(withFeedback("useful", daysAgo(1)).component_breakdown.risk.total).toBe(0);
  });
});

describe("computeScore — eligibility short-circuit", () => {
  it("suppressed=true makes eligible false while score is still a real computed number", () => {
    const inputs = baseInputs({
      fit: {
        schoolType: "high_school",
        schoolState: "TX",
        territoryStates: undefined,
        contactsTotal: 2,
        contactsWithDecisionTitle: 1,
      },
      demandHits: [demandHit()],
      eligibility: { suppressed: true, onlyInvalidEmailContacts: false, hasActiveDuplicateDeal: false },
    });
    const result = computeScore(inputs);
    expect(result.eligible).toBe(false);
    expect(result.gates).toEqual(
      expect.arrayContaining([{ code: "SUPPRESSED", note: "ineligible" }]),
    );
    expect(typeof result.score).toBe("number");
    expect(result.score).toBeGreaterThan(0);
  });

  it("onlyInvalidEmailContacts=true triggers INVALID_EMAIL without zeroing the score", () => {
    const inputs = baseInputs({
      eligibility: { suppressed: false, onlyInvalidEmailContacts: true, hasActiveDuplicateDeal: false },
    });
    const result = computeScore(inputs);
    expect(result.eligible).toBe(false);
    expect(result.gates).toEqual(
      expect.arrayContaining([{ code: "INVALID_EMAIL", note: "ineligible_for_email" }]),
    );
    expect(result.score).toBeGreaterThan(0);
  });

  it("hasActiveDuplicateDeal=true triggers DUPLICATE_ACTIVE_OPPORTUNITY", () => {
    const inputs = baseInputs({
      eligibility: { suppressed: false, onlyInvalidEmailContacts: false, hasActiveDuplicateDeal: true },
    });
    const result = computeScore(inputs);
    expect(result.eligible).toBe(false);
    expect(result.gates).toEqual(
      expect.arrayContaining([
        { code: "DUPLICATE_ACTIVE_OPPORTUNITY", note: "route_to_existing_owner" },
      ]),
    );
  });

  it("no gates triggered leaves eligible true and gates empty", () => {
    const result = computeScore(baseInputs());
    expect(result.eligible).toBe(true);
    expect(result.gates).toEqual([]);
  });
});

describe("computeScore — missing-data honesty", () => {
  it("returns a real Explanation with missing_data populated and no fabricated positive reasons when there is truly no data", () => {
    const inputs = baseInputs({
      fit: {
        schoolType: "high_school",
        schoolState: "TX",
        territoryStates: undefined, // national -> legitimate FIT_GEOGRAPHY credit
        contactsTotal: 0,
        contactsWithDecisionTitle: 0,
      },
      demandHits: [],
      engagement: { replies: [] },
      relationship: { wonDeal: null, futureClosedLostDeal: null },
      risk: { latestFeedback: null, staleOutreachNoReply: false, onlyInferredContacts: false },
    });
    const result = computeScore(inputs);

    // Every component with no real evidence source is honestly 0.
    expect(result.component_breakdown.demand.total).toBe(0);
    expect(result.component_breakdown.demand.reasons).toEqual([]);
    expect(result.component_breakdown.engagement.total).toBe(0);
    expect(result.component_breakdown.engagement.reasons).toEqual([]);
    expect(result.component_breakdown.relationship.total).toBe(0);
    expect(result.component_breakdown.relationship.reasons).toEqual([]);
    expect(result.component_breakdown.risk.total).toBe(0);
    expect(result.component_breakdown.risk.reasons).toEqual([]);

    // The only fit reasons present are ones legitimately derived from real
    // provided facts (schoolType is always known; national territory is a
    // real tenant setting) — never invented.
    const fitCodes = result.component_breakdown.fit.reasons.map((r) => r.code);
    expect(fitCodes).toEqual(
      expect.arrayContaining(["FIT_ACCOUNT_TYPE", "FIT_GEOGRAPHY"]),
    );
    expect(fitCodes).not.toContain("FIT_READINESS");
    expect(fitCodes).not.toContain("FIT_BUYING_ROLE_COVERAGE");

    expect(result.missing_data.length).toBeGreaterThan(0);
    expect(result.missing_data).toEqual(
      expect.arrayContaining([
        "no enrollment or budget data source available",
        "no readiness/procurement evidence detected",
        "no contacts found",
        "no first-party or public demand signals detected",
        "no referral, in-person-event, or champion-relationship data source available",
      ]),
    );
    expect(result.top_positive_reasons.length).toBeLessThanOrEqual(3);
    expect(result.evidence_ids).toEqual([]);
    expect(result.observed_at).toBeNull();
  });
});

describe("computeScore — feedback drives risk", () => {
  it("wrong_account feedback produces exactly a 25-point deduction versus an otherwise-identical input", () => {
    const withoutFeedback = computeScore(
      baseInputs({
        demandHits: [demandHit()],
        fit: {
          schoolType: "high_school",
          schoolState: "TX",
          territoryStates: undefined,
          contactsTotal: 2,
          contactsWithDecisionTitle: 1,
        },
      }),
    );
    const withFeedback = computeScore(
      baseInputs({
        demandHits: [demandHit()],
        fit: {
          schoolType: "high_school",
          schoolState: "TX",
          territoryStates: undefined,
          contactsTotal: 2,
          contactsWithDecisionTitle: 1,
        },
        risk: {
          latestFeedback: {
            id: "fb-1",
            verdict: "wrong_account",
            createdAt: new Date("2026-07-23T00:00:00.000Z"),
          },
          staleOutreachNoReply: false,
          onlyInferredContacts: false,
        },
      }),
    );

    expect(withFeedback.component_breakdown.risk.total).toBe(25);
    expect(withoutFeedback.component_breakdown.risk.total).toBe(0);
    expect(withoutFeedback.score - withFeedback.score).toBe(25);
    expect(withFeedback.eligible).toBe(true); // feedback affects risk, not eligibility gates
    expect(withFeedback.top_negative_reasons).toEqual(
      expect.arrayContaining(["Seller feedback: wrong account (-25)"]),
    );
  });

  it("a verdict other than wrong_account contributes no risk deduction", () => {
    const result = computeScore(
      baseInputs({
        risk: {
          latestFeedback: {
            id: "fb-2",
            verdict: "useful",
            createdAt: new Date("2026-07-23T00:00:00.000Z"),
          },
          staleOutreachNoReply: false,
          onlyInferredContacts: false,
        },
      }),
    );
    expect(result.component_breakdown.risk.total).toBe(0);
  });
});
