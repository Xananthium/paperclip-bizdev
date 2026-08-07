/** Outreach-priority routing (blueprint §7.3) — a derived 0-32 view routed
 * against pack governance thresholds (24/17/10), and the §7.4 minimum
 * research gate. Packs without governance get null routes: opt-in only. */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/db/client", () => ({ db: {}, sql: {} }));

import {
  computePriority,
  governanceOf,
  researchGateMissing,
  routeFor,
} from "@/scoring/priority";
import type { DetectedSignal, PackLane } from "@/pipeline/steps/shared";
import type { Explanation } from "@/scoring/spec";

const NOW = new Date("2026-08-06T12:00:00Z");

function sig(daysAgo: number, key = "builder_fingerprint"): DetectedSignal {
  return {
    key,
    label: key,
    matchedText: "observed on the live site",
    sourceUrl: "https://example.com",
    evidencePhrase: "the site appears to run on a hosted builder",
    evidencePhrases: null,
    weight: 10,
    detectedAt: new Date(NOW.getTime() - daysAgo * 86400_000),
  };
}

function explanation(over: Partial<Explanation["component_breakdown"]> = {}): Explanation {
  return {
    score: 55,
    score_version: "test",
    calculated_at: NOW.toISOString(),
    eligible: true,
    tier: "P1",
    component_breakdown: {
      fit: { total: 30, max: 40, reasons: [] },
      demand: { total: 20, max: 35, reasons: [] },
      engagement: { total: 5, max: 15, reasons: [] },
      relationship: { total: 5, max: 10, reasons: [] },
      risk: { total: 0, reasons: [] },
      ...over,
    },
    top_positive_reasons: [],
    top_negative_reasons: [],
    evidence_ids: [],
    observed_at: null,
    missing_data: [],
    gates: [],
  };
}

const LANE: PackLane = {
  key: "migration",
  label: "Migration",
  priority: 1,
  hypothesis: "may be paying for a builder while struggling to update",
  reasonsWrong: "the plan may be free or the site recently refreshed",
  signalKeys: ["builder_fingerprint"],
};

const GOV = {
  routingThresholds: [
    { min: 24, route: "priority" as const },
    { min: 17, route: "warm_learning" as const },
    { min: 10, route: "nurture_trigger_only" as const },
    { min: 0, route: "no_outbound" as const },
  ],
};

describe("computePriority", () => {
  it("a well-evidenced, lane-matched, role-verified lead routes priority", () => {
    const r = computePriority({
      explanation: explanation(),
      detected: [sig(3), sig(10, "stale_site")],
      lane: LANE,
      roleVerified: true,
    });
    expect(r.total).toBeGreaterThanOrEqual(24);
    expect(routeFor(GOV, r.total)).toBe("priority");
  });

  it("no evidence and no role → no_outbound", () => {
    const r = computePriority({
      explanation: null,
      detected: [],
      lane: null,
      roleVerified: false,
    });
    expect(r.total).toBeLessThan(10);
    expect(routeFor(GOV, r.total)).toBe("no_outbound");
  });

  it("a disqualifier subtracts hard", () => {
    const base = computePriority({
      explanation: explanation(),
      detected: [sig(3)],
      lane: LANE,
      roleVerified: true,
    });
    const dq = computePriority({
      explanation: explanation(),
      detected: [sig(3)],
      lane: LANE,
      roleVerified: true,
      disqualified: true,
    });
    expect(dq.total).toBe(Math.max(0, base.total - 4));
  });

  it("packs without governance route null — opt-in only", () => {
    expect(governanceOf({})).toBeNull();
    expect(routeFor(null, 32)).toBeNull();
  });
});

describe("researchGateMissing (§7.4)", () => {
  it("passes with two facts, a verified role, a lane hypothesis + counterargument, and claims", () => {
    expect(
      researchGateMissing({
        detected: [sig(3), sig(10, "stale_site")],
        roleVerified: true,
        lane: LANE,
        hasProductTruth: true,
      }),
    ).toEqual([]);
  });

  it("names every missing item", () => {
    const missing = researchGateMissing({
      detected: [sig(3)],
      roleVerified: false,
      lane: null,
      hasProductTruth: false,
    });
    expect(missing).toContain("two_current_facts");
    expect(missing).toContain("verified_role_contact");
    expect(missing).toContain("relevance_hypothesis");
    expect(missing).toContain("hypothesis_counterargument");
    expect(missing).toContain("current_claim_versions");
  });
});
