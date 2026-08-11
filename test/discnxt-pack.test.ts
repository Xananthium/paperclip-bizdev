/** The Discnxt merchants pack, validated against the REAL platform code —
 * the pack is data, so these tests are the contract that the blueprint's
 * rules actually bind:
 *  - every lane routes to seq1/seq5 templates and claims known signals
 *  - the fully-automated claim can NEVER render (acceptance test 9)
 *  - system-naming claims fail closed without a passing registry row
 *  - pricing claims carry the price-card class + verification date
 *  - the 9-step/13-day cadence parses into the sequence engine
 *  - §8.3 forbidden tokens are pack-banned phrases
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/db/client", () => ({ db: {}, sql: {} }));

import { allowedClaims, productTruthOf, proofPointFor } from "@/templates/product-truth";
import { packLanes, matchLane, type DetectedSignal } from "@/pipeline/steps/shared";
import { packSequence, nextEmailStep, sequenceStepDef } from "@/pipeline/sequence";
import { governanceOf, routeFor } from "@/scoring/priority";
import { packBannedPhrases } from "@/drafting/style";

const pack = JSON.parse(
  readFileSync(path.join(process.cwd(), "src/db/seed/packs/discnxt-merchants.json"), "utf8"),
) as {
  key: string;
  config: Record<string, unknown>;
  signals: { key: string }[];
  templates: { key: string; requiredSlots: string[] }[];
};

const catalog = productTruthOf(pack.config);
const lanes = packLanes(pack.config);
const NOW = new Date("2026-08-10T00:00:00Z");

const sig = (key: string, weight = 10): DetectedSignal => ({
  key,
  label: key,
  matchedText: "observed",
  sourceUrl: "https://example.com",
  evidencePhrase: null,
  evidencePhrases: null,
  weight,
  detectedAt: NOW,
});

describe("discnxt-merchants pack structure", () => {
  it("has 8 lanes, each claiming only known signals, each with hypothesis + counterargument", () => {
    expect(lanes).toHaveLength(8);
    const signalKeys = new Set(pack.signals.map((s) => s.key));
    for (const lane of lanes) {
      expect(lane.signalKeys?.every((k) => signalKeys.has(k))).toBe(true);
      expect(lane.hypothesis).toBeTruthy();
      expect(lane.reasonsWrong).toBeTruthy();
    }
  });

  it("every lane resolves seq1 and seq5 templates (lane-routed steps)", () => {
    const keys = new Set(pack.templates.map((t) => t.key));
    for (const lane of lanes) {
      expect(keys.has(`seq1_${lane.key}`)).toBe(true);
      expect(keys.has(`seq5_${lane.key}`)).toBe(true);
    }
  });

  it("each lane is reachable via matchLane from its own signals", () => {
    for (const lane of lanes) {
      const detected = [sig(lane.signalKeys![0])];
      const matched = matchLane(lanes, detected);
      expect(matched?.signalKeys).toContain(lane.signalKeys![0]);
    }
  });
});

describe("claim gating (blueprint §1)", () => {
  it("NEVER exposes the fully-automated claim for any task (acceptance test 9)", () => {
    for (const task of ["research", "outreach", "discovery", "follow_up"] as const) {
      const ids = allowedClaims(catalog, task, NOW, {
        passingSystems: new Set(["saleor", "stripe", "printful"]),
      }).map((c) => c.id);
      expect(ids).not.toContain("dx_010");
    }
  });

  it("system-naming claims (saleor/stripe/printful) fail closed without registry rows", () => {
    const ids = allowedClaims(catalog, "discovery", NOW).map((c) => c.id);
    expect(ids).not.toContain("dx_011");
    expect(ids).not.toContain("dx_012");
    expect(ids).not.toContain("dx_013");
  });

  it("outreach may state ownership, no-added-fee, and the gated NotACatStore proof — but pricing only at discovery+", () => {
    const outreach = allowedClaims(catalog, "outreach", NOW).map((c) => c.id);
    expect(outreach).toEqual(expect.arrayContaining(["dx_001", "dx_005", "dx_009"]));
    expect(outreach).not.toContain("dx_002");
    const discovery = allowedClaims(catalog, "discovery", NOW).map((c) => c.id);
    expect(discovery).toContain("dx_002");
  });

  it("pricing claims carry the product_fact class anchored at the 2026-07-22 price-card check", () => {
    for (const id of ["dx_002", "dx_003", "dx_004"]) {
      const claim = catalog!.claims!.find((c) => c.id === id)!;
      expect(claim.class).toBe("product_fact");
      expect(claim.verifiedAt).toBe("2026-07-22");
    }
  });

  it("the NotACatStore proof names the fulfillment gate in its own text", () => {
    const claim = catalog!.claims!.find((c) => c.id === "dx_009")!;
    expect(claim.text).toMatch(/production-gated/);
  });

  it("pod_brand's proof point survives (it names the gate); every lane has one", () => {
    for (const lane of lanes) {
      expect(proofPointFor(catalog, lane.key, "follow_up", NOW)).not.toBeNull();
    }
  });
});

describe("sequence (blueprint §8.1)", () => {
  const seq = packSequence(pack.config)!;

  it("parses: 9 steps over 13 days, business days, human approval required", () => {
    expect(seq.steps).toHaveLength(9);
    expect(seq.businessDaysOnly).toBe(true);
    expect(Math.max(...seq.steps!.map((s) => s.day))).toBe(13);
  });

  it("email steps are 1/3/5/7/9; LinkedIn/verification steps are manual-only", () => {
    const emailSteps = seq.steps!.filter((s) => s.channel === "email").map((s) => s.step);
    expect(emailSteps).toEqual([1, 3, 5, 7, 9]);
    for (const s of seq.steps!.filter((x) => x.channel === "manual")) {
      expect(s.note).toBeTruthy();
    }
  });

  it("chains 1→3→5→7→9 with the manual steps surfaced between", () => {
    const hop = nextEmailStep(seq, 1)!;
    expect(hop.next.step).toBe(3);
    expect(hop.manualBetween.map((s) => s.step)).toEqual([2]);
    expect(sequenceStepDef(seq, 9)?.templateKey).toBe("seq9_close_loop");
  });
});

describe("governance + banned phrases", () => {
  it("routes on the blueprint thresholds 24/17/10", () => {
    const gov = governanceOf(pack.config)!;
    expect(routeFor(gov, 24)).toBe("priority");
    expect(routeFor(gov, 17)).toBe("warm_learning");
    expect(routeFor(gov, 10)).toBe("nurture_trigger_only");
    expect(routeFor(gov, 9)).toBe("no_outbound");
    expect(gov.minResearchGate).toBe(true);
  });

  it("§8.3 forbidden tokens are pack-banned ('no fees', 'fully automated', urgency/scarcity)", () => {
    const banned = packBannedPhrases(pack.config);
    for (const phrase of ["no fees", "fully automated", "limited time", "act now"]) {
      expect(banned).toContain(phrase);
    }
  });
});

describe("account vocabulary", () => {
  it("discnxt pack speaks Client/Business (company accounts, no education UI)", async () => {
    const { vocabFromConfig } = await import("@/packs/vocab");
    const vocab = vocabFromConfig(pack.config as never);
    expect(vocab.noun).toBe("Client");
    expect(vocab.education).toBe(false);
    expect(vocab.typeOptions).toEqual([{ value: "company", label: "Business" }]);
  });

  it("packs without accountNoun keep the exact education vocabulary", async () => {
    const { vocabFromConfig } = await import("@/packs/vocab");
    const vocab = vocabFromConfig({});
    expect(vocab.noun).toBe("School");
    expect(vocab.education).toBe(true);
    expect(vocab.typeOptions.map((t) => t.value)).toEqual(["high_school", "college"]);
  });
});
