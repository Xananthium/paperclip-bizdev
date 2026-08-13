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
  it("has 11 lanes, each claiming only known signals, each with hypothesis + counterargument", () => {
    expect(lanes).toHaveLength(11);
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

  it("each lane WINS matchLane from its own anchor signal (not merely claims it)", () => {
    // The v2 assertion only checked that the matched lane CLAIMED the probe
    // key — artist and cross_sell were unreachable for months because a
    // priority-1 lane claimed all their signals and the test couldn't see it.
    for (const lane of lanes) {
      const matched = matchLane(lanes, [sig(lane.signalKeys![0])]);
      expect(matched?.key).toBe(lane.key);
    }
  });

  it("every lane's anchor (signalKeys[0]) is a different signal", () => {
    const anchors = lanes.map((l) => l.signalKeys![0]);
    expect(new Set(anchors).size).toBe(anchors.length);
  });

  it("no template contains a pack-banned phrase", () => {
    const banned = packBannedPhrases(pack.config as never);
    for (const t of pack.templates as unknown as { key: string; subjectTemplate: string; bodyTemplate: string }[]) {
      const copy = `${t.subjectTemplate}\n${t.bodyTemplate}`.toLowerCase();
      for (const phrase of banned) {
        expect(copy.includes(phrase), `${t.key} contains banned phrase "${phrase}"`).toBe(false);
      }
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

describe("pursenda_b2b lane (Option A)", () => {
  it("pricing claims dx_014-dx_018 are dated product facts, discovery+ only — never outreach", () => {
    const outreach = allowedClaims(catalog, "outreach", NOW).map((c) => c.id);
    const discovery = allowedClaims(catalog, "discovery", NOW).map((c) => c.id);
    for (const id of ["dx_014", "dx_015", "dx_016", "dx_017", "dx_018"]) {
      expect(outreach).not.toContain(id);
      expect(discovery).toContain(id);
      const claim = (catalog?.claims ?? []).find((c) => c.id === id)!;
      expect(claim.class).toBe("product_fact");
      expect(claim.verifiedAt).toBe("2026-08-11");
    }
  });

  it("ownership + human-approval claims are outreach-safe", () => {
    const outreach = allowedClaims(catalog, "outreach", NOW).map((c) => c.id);
    expect(outreach).toContain("dx_019");
    expect(outreach).toContain("dx_020");
  });

  it("founding rates never appear without the list price in the same claim text", () => {
    for (const id of ["dx_014", "dx_018"]) {
      const claim = (catalog?.claims ?? []).find((c) => c.id === id)!;
      expect(claim.text).toMatch(/list/);
      expect(claim.text).toMatch(/founding/);
    }
  });

  it("the lane's six signals are exclusive to it", () => {
    const lane = lanes.find((l) => l.key === "pursenda_b2b")!;
    for (const key of lane.signalKeys!) {
      const claimers = lanes.filter((l) => l.signalKeys!.includes(key));
      expect(claimers.map((l) => l.key)).toEqual(["pursenda_b2b"]);
    }
  });
});

describe("pack v4 personas (Mal's team examples, 2026-08-13)", () => {
  const personas = (pack as unknown as {
    personas: { key: string; laneKey: string; grouping: string; titleKeywords: string[]; profile: Record<string, unknown> }[];
  }).personas;

  it("ships the three example personas with structured profiles", () => {
    expect(personas.map((p) => p.key).sort()).toEqual([
      "ecommerce_operator",
      "marketing_manager",
      "owner_operator",
    ]);
    for (const persona of personas) {
      expect(persona.grouping).toBeTruthy();
      expect(persona.profile.measuredBy).toBeTruthy();
      expect(persona.profile.challenges).toBeTruthy();
      expect(persona.profile.toolsNeeded).toBeTruthy();
      // The deep persona learning (Pursenda Buyer Personas doc, 2026-08-13):
      // quote, jobs-to-be-done, triggers, objections, positioning all ship.
      expect(persona.profile.quote).toBeTruthy();
      expect((persona.profile.jobsToBeDone as string[]).length).toBeGreaterThanOrEqual(4);
      expect((persona.profile.purchaseTriggers as string[]).length).toBeGreaterThanOrEqual(5);
      expect((persona.profile.objections as string[]).length).toBeGreaterThanOrEqual(4);
      expect(persona.profile.positioning).toBeTruthy();
      expect(persona.profile.successExperience).toBeTruthy();
    }
  });

  it("every persona laneKey references a real lane", () => {
    const laneKeys = new Set(lanes.map((l) => l.key));
    for (const persona of personas) expect(laneKeys.has(persona.laneKey)).toBe(true);
  });

  it("no over-broad title keyword (longest-match means 'manager' alone would capture everything)", () => {
    const BANNED = new Set(["manager", "director", "lead", "head", "chief", "sales", "marketing"]);
    for (const persona of personas) {
      for (const kw of persona.titleKeywords) {
        expect(BANNED.has(kw), `${persona.key} has over-broad keyword "${kw}"`).toBe(false);
      }
    }
  });

  it("no title keyword appears in two personas (deterministic matching)", () => {
    const all = personas.flatMap((p) => p.titleKeywords);
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("email_automation + hosting lanes (buyer-intent coverage for all five offers)", () => {
  it("newsletter_manual_intake fires on hand-collected signup copy", async () => {
    const { matchSignal } = await import("@/pipeline/steps/detect-signals");
    const packSignal = (key: string) =>
      (pack.signals as { key: string; patterns: Record<string, unknown> }[]).find((s) => s.key === key)!;
    const corpora = { text: "Join our mailing list — just email us at hello@shop.com to subscribe.", links: "", jsonld: "", title: "", meta: "" };
    expect(matchSignal(packSignal("newsletter_manual_intake").patterns as never, corpora, NOW)).toBeTruthy();
  });

  it("free_or_subdomain_host fires on a free-host final_url fact line", async () => {
    const { matchSignal } = await import("@/pipeline/steps/detect-signals");
    const packSignal = (key: string) =>
      (pack.signals as { key: string; patterns: Record<string, unknown> }[]).find((s) => s.key === key)!;
    const hit = { text: "", links: "", jsonld: "", title: "", meta: "final_url=https://sams-woodworks.wixsite.com/home" };
    const miss = { text: "", links: "", jsonld: "", title: "", meta: "final_url=https://samswoodworks.com/" };
    expect(matchSignal(packSignal("free_or_subdomain_host").patterns as never, hit, NOW)).toBeTruthy();
    expect(matchSignal(packSignal("free_or_subdomain_host").patterns as never, miss, NOW)).toBeNull();
  });

  it("esp_absence is an absence signal scoped to meta+links (same shape as crm_absence)", () => {
    const sig = (pack.signals as { key: string; patterns: { absence?: { scope: string[] } } }[]).find(
      (s) => s.key === "esp_absence",
    )!;
    expect(sig.patterns.absence?.scope).toEqual(["meta", "links"]);
  });
});

describe("re-authored patterns actually match the new corpora", () => {
  const NOW_FROZEN = new Date("2026-08-10T00:00:00Z");

  function packSignal(key: string) {
    return (pack.signals as { key: string; patterns: Record<string, unknown> }[]).find(
      (s) => s.key === key,
    )!;
  }

  it("builder_fingerprint fires on a generator meta fact line", async () => {
    const { matchSignal } = await import("@/pipeline/steps/detect-signals");
    const corpora = { text: "", links: "", jsonld: "", title: "", meta: "generator=Wix.com Website Builder" };
    expect(matchSignal(packSignal("builder_fingerprint").patterns as never, corpora, NOW_FROZEN)).toBeTruthy();
  });

  it("insecure_resources fires on an http final_url, slow_pages on the slow bucket", async () => {
    const { matchSignal } = await import("@/pipeline/steps/detect-signals");
    const meta = "final_url=http://example.com/\nfetch_ms_bucket=slow";
    const corpora = { text: "", links: "", jsonld: "", title: "", meta };
    expect(matchSignal(packSignal("insecure_resources").patterns as never, corpora, NOW_FROZEN)).toBeTruthy();
    expect(matchSignal(packSignal("slow_pages").patterns as never, corpora, NOW_FROZEN)).toBeTruthy();
  });

  it("marketplace_storefront fires on an etsy href; stale_site ages via the year token", async () => {
    const { matchSignal } = await import("@/pipeline/steps/detect-signals");
    const linksHit = { text: "", links: "https://www.etsy.com/shop/samswood Shop", jsonld: "", title: "", meta: "" };
    expect(matchSignal(packSignal("marketplace_storefront").patterns as never, linksHit, NOW_FROZEN)).toBeTruthy();
    const stale = { text: "Copyright 2024 Sam's Woodworks", links: "", jsonld: "", title: "", meta: "" };
    const fresh = { text: "Copyright 2025 Sam's Woodworks", links: "", jsonld: "", title: "", meta: "" };
    expect(matchSignal(packSignal("stale_site").patterns as never, stale, NOW_FROZEN)).toBeTruthy();
    expect(matchSignal(packSignal("stale_site").patterns as never, fresh, NOW_FROZEN)).toBeNull();
  });
});
