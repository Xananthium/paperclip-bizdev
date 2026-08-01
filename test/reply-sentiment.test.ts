import { describe, expect, it, vi } from "vitest";

vi.mock("@/adapters/ai/tenant", () => ({ generateForTenant: vi.fn() }));

import { generateForTenant } from "@/adapters/ai/tenant";
import {
  classifyReplySentiment,
  classifySentimentDeterministic,
} from "@/engagement/reply-sentiment";
import { computeScore, type ScoreInputs } from "@/scoring/engine";

const generateMock = vi.mocked(generateForTenant);
const tenant = { id: "t1", settings: {} };

describe("classifySentimentDeterministic", () => {
  it("detects opt-out even when wrapped in politeness", () => {
    expect(classifySentimentDeterministic("Thanks so much, but please remove me from your list")).toBe("opt_out");
    expect(classifySentimentDeterministic("UNSUBSCRIBE")).toBe("opt_out");
    expect(classifySentimentDeterministic("stop emailing me")).toBe("opt_out");
  });

  it("detects declines without an opt-out request", () => {
    expect(classifySentimentDeterministic("We're not interested at this time.")).toBe("negative");
    expect(classifySentimentDeterministic("No thanks — we're all set for equipment.")).toBe("negative");
  });

  it("negative wins over positive-looking fragments", () => {
    expect(classifySentimentDeterministic("Not interested in scheduling anything.")).toBe("negative");
  });

  it("detects explicit interest", () => {
    expect(classifySentimentDeterministic("This sounds great — can we schedule a call next week?")).toBe("positive");
    expect(classifySentimentDeterministic("Send me the pricing sheet please")).toBe("positive");
  });

  it("defaults to neutral for out-of-office noise", () => {
    expect(classifySentimentDeterministic("I am out of the office until Monday.")).toBe("neutral");
  });
});

describe("classifyReplySentiment (LLM path)", () => {
  it("uses the model's word when valid", async () => {
    generateMock.mockResolvedValueOnce({ ok: true, text: "positive" });
    expect(await classifyReplySentiment(tenant, "hmm interesting, maybe")).toBe("positive");
  });

  it("falls back to keyword rules when the provider fails", async () => {
    generateMock.mockResolvedValueOnce({ ok: false, reason: "bad_status", detail: "HTTP 429" });
    expect(await classifyReplySentiment(tenant, "please schedule a demo")).toBe("positive");
  });

  it("never lets the model override a deterministic opt-out", async () => {
    generateMock.mockResolvedValueOnce({ ok: true, text: "neutral" });
    expect(await classifyReplySentiment(tenant, "thanks! unsubscribe me please")).toBe("opt_out");
  });

  it("discards garbage model output in favour of the rules", async () => {
    generateMock.mockResolvedValueOnce({ ok: true, text: "definitely a hot lead!!" });
    expect(await classifyReplySentiment(tenant, "I am out of office")).toBe("neutral");
  });
});

describe("computeScore — sentiment-weighted engagement", () => {
  function inputs(replies: ScoreInputs["engagement"]["replies"]): ScoreInputs {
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
      engagement: { replies },
      relationship: { wonDeal: null, futureClosedLostDeal: null },
      risk: { latestFeedback: null, staleOutreachNoReply: false, onlyInferredContacts: false },
      eligibility: { suppressed: false, onlyInvalidEmailContacts: false, hasActiveDuplicateDeal: false },
    };
  }
  const at = new Date("2026-07-22T00:00:00.000Z");

  it("a positive reply scores 12, neutral 3, opt-out 0", () => {
    const result = computeScore(
      inputs([
        { emailId: "e1", repliedAt: at, sentiment: "positive" },
        { emailId: "e2", repliedAt: at, sentiment: "neutral" },
        { emailId: "e3", repliedAt: at, sentiment: "opt_out" },
      ]),
    );
    expect(result.component_breakdown.engagement.total).toBe(15);
    const byCode = Object.fromEntries(
      result.component_breakdown.engagement.reasons.map((r) => [r.code, r.points]),
    );
    expect(byCode.explicit_positive_reply).toBe(12);
    expect(byCode.human_neutral_reply).toBe(3);
    expect(byCode.declined_reply).toBe(0);
  });

  it("an unclassified (legacy) reply still scores the old neutral 3", () => {
    const result = computeScore(inputs([{ emailId: "e1", repliedAt: at }]));
    expect(result.component_breakdown.engagement.total).toBe(3);
  });

  it("the 15-point cap holds against stacked positives", () => {
    const result = computeScore(
      inputs(
        Array.from({ length: 5 }, (_, i) => ({
          emailId: `e${i}`,
          repliedAt: at,
          sentiment: "positive",
        })),
      ),
    );
    expect(result.component_breakdown.engagement.total).toBe(15);
  });
});
