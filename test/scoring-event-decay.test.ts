import { describe, expect, it } from "vitest";
import { computeScore, type DemandSignalHit, type ScoreInputs } from "@/scoring/engine";
import { effectiveAgeDays, DEMAND_SIGNAL_CATALOG } from "@/scoring/spec";
import { EVENT_SIGNAL_KEY } from "@/scoring/event-signals";

const NOW = new Date("2026-07-31T00:00:00Z");

function baseInputs(overrides: Partial<ScoreInputs> = {}): ScoreInputs {
  return {
    now: NOW,
    fit: {
      schoolType: "company",
      schoolState: "IL",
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

function eventHit(overrides: Partial<DemandSignalHit> = {}): DemandSignalHit {
  return {
    id: "link-1",
    signalKey: EVENT_SIGNAL_KEY,
    label: "Event sponsor: Midwest Sim Cup",
    matchedText: "Sponsor of Midwest Sim Cup on 2026-08-15",
    sourceUrl: "/events/event-1",
    detectedAt: new Date("2026-06-01T00:00:00Z"),
    eventDate: new Date("2026-08-15T00:00:00Z"),
    ...overrides,
  };
}

function demandReason(explanation: ReturnType<typeof computeScore>, code: string) {
  return explanation.component_breakdown.demand.reasons.find((r) => r.code === code);
}

describe("effectiveAgeDays", () => {
  it("ages from detectedAt when there is no event date (existing behavior)", () => {
    expect(effectiveAgeDays(new Date("2026-07-01T00:00:00Z"), null, NOW)).toBe(30);
    expect(effectiveAgeDays(new Date("2026-07-01T00:00:00Z"), undefined, NOW)).toBe(30);
  });

  it("is 0 while the event is still upcoming", () => {
    expect(
      effectiveAgeDays(new Date("2026-06-01T00:00:00Z"), new Date("2026-08-15T00:00:00Z"), NOW),
    ).toBe(0);
  });

  it("is 0 on the event's last day", () => {
    expect(
      effectiveAgeDays(new Date("2026-06-01T00:00:00Z"), new Date("2026-07-31T00:00:00Z"), NOW),
    ).toBe(0);
  });

  it("ages from the event date once it has passed", () => {
    expect(
      effectiveAgeDays(new Date("2026-06-01T00:00:00Z"), new Date("2026-07-17T00:00:00Z"), NOW),
    ).toBe(14);
  });

  it("never goes negative", () => {
    expect(
      effectiveAgeDays(new Date("2026-08-01T00:00:00Z"), null, NOW),
    ).toBe(0);
  });
});

describe("computeScore — event sponsorship demand", () => {
  it("holds the full 10 points while the event is upcoming, even for an old link", () => {
    const explanation = computeScore(
      baseInputs({ demandHits: [eventHit({ detectedAt: new Date("2026-06-01T00:00:00Z") })] }),
    );
    const reason = demandReason(explanation, "ACT_EVENT_OR_SPONSOR_ANNOUNCEMENT")!;
    expect(reason.points).toBe(10);
    expect(reason.label).toBe("Event sponsor: Midwest Sim Cup");
    expect(explanation.evidence_ids).toContain("link-1");
  });

  it("halves to ~5 points 14 days after the event ended (halfLife 14)", () => {
    expect(DEMAND_SIGNAL_CATALOG.ACT_EVENT_OR_SPONSOR_ANNOUNCEMENT.halfLifeDays).toBe(14);
    const explanation = computeScore(
      baseInputs({ demandHits: [eventHit({ eventDate: new Date("2026-07-17T00:00:00Z") })] }),
    );
    expect(demandReason(explanation, "ACT_EVENT_OR_SPONSOR_ANNOUNCEMENT")!.points).toBe(5);
  });

  it("regression: a hit without eventDate at exactly its half-life still halves", () => {
    // sim_racing → EDU_QUOTE_OR_CONSULT, base 15, halfLife 30.
    const explanation = computeScore(
      baseInputs({
        demandHits: [
          {
            id: "signal-1",
            signalKey: "sim_racing",
            label: "Sim racing mention",
            matchedText: "our sim racing rig",
            sourceUrl: "https://example.edu/esports",
            detectedAt: new Date("2026-07-01T00:00:00Z"), // 30 days before NOW
          },
        ],
      }),
    );
    expect(demandReason(explanation, "EDU_QUOTE_OR_CONSULT")!.points).toBe(7.5);
  });

  it("grants no FIT_READINESS points — sponsorship is a trigger, not procurement", () => {
    const explanation = computeScore(baseInputs({ demandHits: [eventHit()] }));
    const readiness = explanation.component_breakdown.fit.reasons.find(
      (r) => r.code === "FIT_READINESS",
    );
    expect(readiness?.points ?? 0).toBe(0);
  });

  it("caps PUBLIC_TRIGGER at 12 alongside another public-trigger hit", () => {
    // grants_funding → EDU_BOARD_BUDGET_PROCUREMENT (base 12, PUBLIC_TRIGGER).
    // 12 + 10 = 22 raw, bucket capped at 12.
    const withBoth = computeScore(
      baseInputs({
        demandHits: [
          eventHit(),
          {
            id: "signal-grants",
            signalKey: "grants_funding",
            label: "Grant funding",
            matchedText: "board approved grant",
            sourceUrl: "https://example.edu/board",
            detectedAt: NOW,
          },
        ],
      }),
    );
    const withGrantsOnly = computeScore(
      baseInputs({
        demandHits: [
          {
            id: "signal-grants",
            signalKey: "grants_funding",
            label: "Grant funding",
            matchedText: "board approved grant",
            sourceUrl: "https://example.edu/board",
            detectedAt: NOW,
          },
        ],
      }),
    );
    expect(withBoth.component_breakdown.demand.total).toBe(
      withGrantsOnly.component_breakdown.demand.total,
    );
  });
});
