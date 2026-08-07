import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("@/adapters/ai/tenant", () => ({
  generateForTenant: vi.fn(),
}));

import { generateForTenant } from "@/adapters/ai/tenant";
import {
  buildEvidenceObjects,
  extractJson,
  produceReachDraft,
  type ReachDraftInputs,
} from "@/drafting/reach-draft";
import { evaluateScores, JUDGE_DIMENSIONS, type JudgeDimension } from "@/drafting/reach-judge";

const generateMock = vi.mocked(generateForTenant);

const GOOD_BODY = [
  "Your athletics page announced an esports lab opening this fall, and the write-up mentions sim racing twice.",
  "I may be connecting the wrong dots, but it made me wonder whether racing seats made the lab plan or are still waiting on the spring budget?",
  "We build full-motion simulator bundles for schools. If it would help, I can send the one-page spec other athletic directors have used for grant applications — and if this is off target for you, happy to be corrected.",
].join("\n\n");

function goodDraftJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    subject: "sim racing in the new lab",
    body: GOOD_BODY,
    evidence_used: ["signal_1"],
    claim_flags: [],
    rationale: "The lab announcement is the strongest signal.",
    follow_up_condition: "If no reply in 4 business days, add the grant-spec angle.",
    ...overrides,
  });
}

function perfectScores(): Record<JudgeDimension, number> {
  return Object.fromEntries(JUDGE_DIMENSIONS.map((d) => [d, 4])) as Record<JudgeDimension, number>;
}

function inputs(overrides: Partial<ReachDraftInputs> = {}): ReachDraftInputs {
  return {
    tenant: {
      id: "t1",
      name: "Init Esports",
      settings: { aiModel: "llama-3.3-70b-versatile" },
      branding: { postalAddress: "8 The Green #16297, Dover, DE 19901, US" },
    },
    school: { name: "Riverside High School", type: "high_school", city: "Dayton", state: "OH" },
    lead: { id: "lead-1", summary: "Snapshot: Riverside High School — score 62/100." },
    contact: { name: "Jordan Alvarez", title: "Athletic Director", email: "jalvarez@riverside.edu" },
    connection: { fromName: "JC" },
    detectedSignals: [
      {
        key: "esports_program",
        label: "Esports program",
        matchedText: "our new esports lab opens this fall",
        sourceUrl: "https://riverside.edu/athletics",
      } as ReachDraftInputs["detectedSignals"][number],
    ],
    trackingToken: "tok123",
    baseUrl: "http://localhost:3200",
    noteBodies: [],
    ...overrides,
  };
}

beforeEach(() => {
  generateMock.mockReset();
});

describe("extractJson", () => {
  it("parses bare, fenced, and prose-wrapped JSON", () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Here you go:\n{"a":1}\nHope that helps!')).toEqual({ a: 1 });
  });
  it("returns null on garbage", () => {
    expect(extractJson("no json here")).toBeNull();
    expect(extractJson('{"broken":')).toBeNull();
  });
});

describe("evaluateScores", () => {
  it("passes a strong draft", () => {
    const outcome = evaluateScores(perfectScores());
    expect(outcome).toMatchObject({ total: 40, pass: true });
  });
  it("fails below 32 total", () => {
    const scores = { ...perfectScores(), natural_voice: 1, value_restraint: 1, length_load: 1 };
    expect(evaluateScores(scores).pass).toBe(false);
  });
  it("fails any zero even with a high total", () => {
    const scores = { ...perfectScores(), observation: 0 };
    expect(evaluateScores(scores).total).toBe(36);
    expect(evaluateScores(scores).pass).toBe(false);
  });
  it("fails claim_accuracy or autonomy below 3", () => {
    expect(evaluateScores({ ...perfectScores(), claim_accuracy: 2 }).pass).toBe(false);
    expect(evaluateScores({ ...perfectScores(), autonomy: 2 }).pass).toBe(false);
  });
});

describe("buildEvidenceObjects", () => {
  it("dedupes identical signal matches and includes summary + facts", () => {
    const input = inputs();
    input.detectedSignals = [input.detectedSignals[0], { ...input.detectedSignals[0] }];
    const evidence = buildEvidenceObjects(input);
    expect(evidence.filter((e) => e.kind === "signal")).toHaveLength(1);
    expect(evidence.some((e) => e.id === "research_summary")).toBe(true);
    expect(evidence.some((e) => e.id === "account_fact")).toBe(true);
    expect(evidence.some((e) => e.id === "contact_fact")).toBe(true);
  });

  it("annotates signal evidence with its observed age", () => {
    const input = inputs();
    input.detectedSignals = [
      { ...input.detectedSignals[0], detectedAt: new Date(Date.now() - 3 * 86_400_000) },
    ] as typeof input.detectedSignals;
    const [signal] = buildEvidenceObjects(input).filter((e) => e.kind === "signal");
    expect(signal.text).toContain("(observed 3 days ago)");
    expect(signal.text).not.toContain("STALE");
  });

  it("flags evidence older than the stale window so the judge can see it", () => {
    const input = inputs();
    input.detectedSignals = [
      { ...input.detectedSignals[0], detectedAt: new Date(Date.now() - 400 * 86_400_000) },
    ] as typeof input.detectedSignals;
    const [signal] = buildEvidenceObjects(input).filter((e) => e.kind === "signal");
    expect(signal.text).toContain("STALE");
    expect(signal.text).toContain("do not present as current");
  });

  it("stays silent about age when detectedAt is unknown", () => {
    const input = inputs();
    const [signal] = buildEvidenceObjects(input).filter((e) => e.kind === "signal");
    expect(signal.text).not.toContain("observed");
  });

  it("injects only product-truth-approved claims as product_fact evidence", () => {
    const pack = {
      config: {
        productTruth: {
          claims: [
            { id: "pt_001", status: "approved_public_fact", text: "Runs in any modern browser." },
            { id: "pt_002", status: "needs_substantiation", text: "10x ROI for every customer." },
            {
              id: "pt_003",
              status: "approved_public_fact",
              text: "Discovery-only fact.",
              safeFor: ["discovery"],
            },
          ],
        },
      },
    };
    const evidence = buildEvidenceObjects(inputs({ pack }));
    const claims = evidence.filter((e) => e.kind === "product_fact");
    expect(claims.map((c) => c.id)).toEqual(["claim_pt_001"]);
    expect(claims[0].text).toBe("Runs in any modern browser.");
  });

  it("injects no product facts when the pack has no productTruth (the live esports pack)", () => {
    const noPack = buildEvidenceObjects(inputs());
    const emptyConfig = buildEvidenceObjects(inputs({ pack: { config: {} } }));
    expect(noPack.some((e) => e.kind === "product_fact")).toBe(false);
    expect(emptyConfig.some((e) => e.kind === "product_fact")).toBe(false);
  });
});

describe("produceReachDraft", () => {
  it("assembles greeting + model body + compliance footer on success", async () => {
    generateMock
      .mockResolvedValueOnce({ ok: true, text: goodDraftJson() })
      .mockResolvedValueOnce({ ok: true, text: JSON.stringify(perfectScores()) });

    const result = await produceReachDraft(inputs());
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.bodyText.startsWith("Hi Jordan,\n\n")).toBe(true);
    expect(result.bodyText).toContain(GOOD_BODY);
    expect(result.bodyText).toContain("http://localhost:3200/api/u/tok123");
    expect(result.bodyText).toContain("8 The Green #16297, Dover, DE 19901, US");
    expect(result.bodyText).toContain("If you'd rather not hear from me:");
    expect(result.subject).toBe("sim racing in the new lab");
    expect(result.meta.judge).toMatchObject({ total: 40, pass: true });
    expect(result.meta.model).toBe("llama-3.3-70b-versatile");
    expect(result.bodyHtml).toContain("<p>");
  });

  it("refuses to draft with no signal or summary evidence", async () => {
    const result = await produceReachDraft(
      inputs({ detectedSignals: [], lead: { id: "lead-1", summary: null } }),
    );
    expect(result).toMatchObject({ ok: false, reason: "no_evidence" });
    expect(generateMock).not.toHaveBeenCalled();
  });

  it("falls back when generation fails, without a retry spend", async () => {
    generateMock.mockResolvedValueOnce({ ok: false, reason: "budget_exhausted", detail: "200/200" });
    const result = await produceReachDraft(inputs());
    expect(result).toMatchObject({ ok: false, reason: "generation_failed" });
    // budget_exhausted must never trigger a second call.
    expect(generateMock).toHaveBeenCalledTimes(1);
  });

  it("falls back after two unparseable attempts", async () => {
    generateMock
      .mockResolvedValueOnce({ ok: true, text: "I would be happy to help draft this email!" })
      .mockResolvedValueOnce({ ok: true, text: "Certainly! Here is the email you asked for." });
    const result = await produceReachDraft(inputs());
    expect(result).toMatchObject({ ok: false, reason: "bad_json" });
    expect(generateMock).toHaveBeenCalledTimes(2);
  });

  it("falls back when both attempts violate the style contract — and never spends on the judge", async () => {
    generateMock
      .mockResolvedValueOnce({
        ok: true,
        text: goodDraftJson({ body: `${GOOD_BODY} This is exciting! Act now!` }),
      })
      .mockResolvedValueOnce({
        ok: true,
        text: goodDraftJson({ body: `${GOOD_BODY} Just checking in about this!` }),
      });
    const result = await produceReachDraft(inputs());
    expect(result).toMatchObject({ ok: false, reason: "lint_failed" });
    // Two write attempts, zero judge calls on drafts the lint killed.
    expect(generateMock).toHaveBeenCalledTimes(2);
  });

  it("retries once after a lint failure and quotes the violations back", async () => {
    generateMock
      .mockResolvedValueOnce({
        ok: true,
        text: goodDraftJson({ body: `${GOOD_BODY} This is exciting!` }),
      })
      .mockResolvedValueOnce({ ok: true, text: goodDraftJson() })
      .mockResolvedValueOnce({ ok: true, text: JSON.stringify(perfectScores()) });
    const result = await produceReachDraft(inputs());
    expect(result.ok).toBe(true);
    const retryPrompt = generateMock.mock.calls[1][1].prompt;
    expect(retryPrompt).toContain("rejected by the deterministic checker");
    expect(retryPrompt).toContain("body_exclamation");
  });

  it("normalizes a capitalized subject instead of bouncing the draft", async () => {
    generateMock
      .mockResolvedValueOnce({
        ok: true,
        text: goodDraftJson({ subject: "Sim Racing In The New Lab" }),
      })
      .mockResolvedValueOnce({ ok: true, text: JSON.stringify(perfectScores()) });
    const result = await produceReachDraft(inputs());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.subject).toBe("sim racing in the new lab");
    // Normalization means no retry was needed: draft + judge = 2 calls.
    expect(generateMock).toHaveBeenCalledTimes(2);
  });

  it("falls back when the judge scores below the bar", async () => {
    generateMock
      .mockResolvedValueOnce({ ok: true, text: goodDraftJson() })
      .mockResolvedValueOnce({
        ok: true,
        text: JSON.stringify({ ...perfectScores(), claim_accuracy: 1, observation: 1 }),
      });
    const result = await produceReachDraft(inputs());
    expect(result).toMatchObject({ ok: false, reason: "judge_failed" });
  });

  it("falls back when the judge itself is unavailable", async () => {
    generateMock
      .mockResolvedValueOnce({ ok: true, text: goodDraftJson() })
      .mockResolvedValueOnce({ ok: false, reason: "timeout" });
    const result = await produceReachDraft(inputs());
    expect(result).toMatchObject({ ok: false, reason: "judge_unavailable" });
  });
});

/** Ordering guarantees on the pipeline source, in the same style as
 * sponsor-draft-gate.test.ts: REACH may only run AFTER every safety gate,
 * and the template path must remain as the universal fallback. */
describe("draft-email REACH integration (structural)", () => {
  const SOURCE = readFileSync(
    join(__dirname, "..", "src", "pipeline", "steps", "draft-email.ts"),
    "utf8",
  );

  it("attempts REACH only after the sponsor, contact, branch, threshold and duplicate gates", () => {
    const reach = SOURCE.indexOf("produceReachDraft(");
    expect(reach).toBeGreaterThan(-1);
    for (const gate of [
      'school.type === "company"',
      "sendableContact(job.tenantId, school.id)",
      "school.isBranch && school.parentSchoolId",
      "meetsDraftThreshold(",
      'eq(emails.status, "pending_approval")',
    ]) {
      expect(SOURCE.indexOf(gate)).toBeGreaterThan(-1);
      expect(SOURCE.indexOf(gate)).toBeLessThan(reach);
    }
  });

  it("enforces the pilot cap before drafting", () => {
    const cap = SOURCE.indexOf("reachPilotCap ?? 30");
    expect(cap).toBeGreaterThan(-1);
    expect(cap).toBeLessThan(SOURCE.indexOf("produceReachDraft("));
  });

  it("keeps the template path and records the fallback reason", () => {
    expect(SOURCE).toContain("templateKey = hasEsports");
    expect(SOURCE).toContain("reachFallback");
  });
});
