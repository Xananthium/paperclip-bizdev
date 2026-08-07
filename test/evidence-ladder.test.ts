/** The evidence ladder + punctuation normalization — the draft-quality fixes
 * behind two live-caught bugs in findthem: "I came across X and noticed
 * opening a new warehouse." (raw lowercased label jammed after "noticed",
 * picked by DB order not strength) and "teams like Vertex Freight Co.." (no
 * punctuation normalization). Ladder: curated rule → pack evidencePhrase
 * (strongest signal by weight) → quoted matchedText → neutral, with the
 * quote/neutral tiers gated on the pack-config opt-in markers so the live
 * esports pack keeps its NO_EVIDENCE wording verbatim. */
import { describe, expect, it } from "vitest";
import {
  buildEvidenceSentence,
  normalizeSentence,
  packUsesEvidenceLadder,
  renderTemplate,
} from "@/templates/render";

/** A pack that opted into the pack-driven outreach features. */
const OPTED_IN = { lanes: [{ key: "l1", label: "L1" }] };

const sig = (
  key: string,
  over: Partial<{
    label: string;
    matchedText: string;
    evidencePhrase: string | null;
    weight: number;
  }> = {},
) => ({
  key,
  label: over.label ?? key.replaceAll("_", " "),
  matchedText: over.matchedText ?? "",
  evidencePhrase: over.evidencePhrase ?? null,
  weight: over.weight ?? 0,
});

describe("buildEvidenceSentence ladder", () => {
  it("still prefers the curated esports sentences over a pack phrase", () => {
    const out = buildEvidenceSentence("Acme College", [
      sig("esports_program", { evidencePhrase: "should not be used", weight: 99 }),
      sig("sim_racing", { weight: 1 }),
    ]);
    expect(out).toMatch(/sim racing/i);
    expect(out).not.toContain("should not be used");
  });

  it("uses the STRONGEST signal's evidencePhrase, not DB order", () => {
    const out = buildEvidenceSentence("Vertex Freight Co.", [
      sig("opening_a_new_warehouse", {
        weight: 5,
        evidencePhrase: "the new warehouse opening",
      }),
      sig("hiring_dispatchers", {
        weight: 15,
        evidencePhrase: "{{client_name}} seems to be hiring dispatchers",
      }),
    ]);
    expect(out).toBe("Vertex Freight Co. seems to be hiring dispatchers.");
  });

  it("composes a fragment phrase into a sentence", () => {
    const out = buildEvidenceSentence("Vertex Freight Co.", [
      sig("opening_a_new_warehouse", {
        weight: 12,
        evidencePhrase: "the new warehouse opening",
      }),
    ]);
    expect(out).toBe(
      "I came across Vertex Freight Co. and noticed the new warehouse opening.",
    );
  });

  it("never emits the raw lowercased label; quotes matchedText instead (opted-in pack)", () => {
    const out = buildEvidenceSentence(
      "Vertex Freight Co.",
      [
        sig("opening_a_new_warehouse", {
          label: "Opening a new warehouse",
          weight: 12,
          matchedText: "We're thrilled to announce our brand new 40,000 sq ft warehouse in Ohio",
        }),
      ],
      "",
      OPTED_IN,
    );
    expect(out).not.toContain("noticed opening a new warehouse");
    expect(out).toContain('"');
    expect(out).toContain("brand new 40,000 sq ft warehouse");
  });

  it("clips long matchedText at a word boundary with an ellipsis", () => {
    const long =
      "We are excited to share that our company has finalized plans for a state of the art distribution facility spanning multiple counties";
    const out = buildEvidenceSentence(
      "Acme",
      [sig("expansion", { weight: 5, matchedText: long })],
      "",
      OPTED_IN,
    );
    expect(out).toContain("…");
    expect(out.length).toBeLessThan(160);
  });

  it("falls to the neutral opener when there is nothing usable (opted-in pack)", () => {
    const out = buildEvidenceSentence(
      "Acme",
      [sig("expansion", { weight: 5, matchedText: "too short" })],
      "",
      OPTED_IN,
    );
    expect(out).toBe("I came across Acme recently and wanted to reach out.");
  });

  it("avoids double periods when a phrase ends with an abbreviation", () => {
    const out = buildEvidenceSentence("X", [
      sig("k", { weight: 5, evidencePhrase: "{{client_name}} acquired Vertex Freight Co." }),
    ]);
    expect(out).toBe("X acquired Vertex Freight Co.");
    expect(out).not.toMatch(/\.\./);
  });

  it("the esports no-op: no rule, no phrases, no opt-in → today's NO_EVIDENCE wording", () => {
    // A lead whose signals hit no curated rule, from a pack that authored no
    // phrases and set no lanes/sequence/productTruth (the live esports pack)
    // must keep the pre-port sentence, never a quote or the generic neutral.
    const out = buildEvidenceSentence("Acme College", [
      sig("sim_racing", { matchedText: "a long enough matched text to be quotable" }),
    ]);
    expect(out).toMatch(/esports or sim racing/);
    expect(out).not.toContain('"');
  });
});

describe("packUsesEvidenceLadder", () => {
  it("is false for the live esports pack config shape", () => {
    expect(packUsesEvidenceLadder({})).toBe(false);
    expect(packUsesEvidenceLadder(null)).toBe(false);
    expect(
      packUsesEvidenceLadder({ discoveryHints: {}, crawlPriorityPatterns: [] }),
    ).toBe(false);
  });

  it("is true when the pack sets lanes, sequence, or productTruth", () => {
    expect(packUsesEvidenceLadder(OPTED_IN)).toBe(true);
    expect(packUsesEvidenceLadder({ sequence: { steps: [] } })).toBe(true);
    expect(packUsesEvidenceLadder({ productTruth: { claims: [] } })).toBe(true);
  });
});

describe("normalizeSentence", () => {
  it('fixes the live "Co.." artifact', () => {
    expect(normalizeSentence("teams like Vertex Freight Co..")).toBe(
      "teams like Vertex Freight Co.",
    );
  });
  it("leaves ellipses alone", () => {
    expect(normalizeSentence("well... maybe")).toBe("well... maybe");
  });
  it("cleans space-before-punctuation and double spaces", () => {
    expect(normalizeSentence("Hello , world  !")).toBe("Hello, world!");
  });
  it('collapses "?." and ",."', () => {
    expect(normalizeSentence("Really?.")).toBe("Really?");
    expect(normalizeSentence("So,.")).toBe("So.");
  });
});

describe("renderTemplate normalization", () => {
  it("normalizes filled templates end-to-end without touching paragraph breaks", () => {
    const out = renderTemplate({
      subjectTemplate: "For {{client_name}}.",
      bodyTemplate: "Hi,\n\nWe work with teams like {{client_name}}.\n\nBest.",
      requiredSlots: ["client_name"],
      slots: { client_name: "Vertex Freight Co." },
    });
    expect(out.ok).toBe(true);
    expect(out.subject).toBe("For Vertex Freight Co.");
    expect(out.text).toContain("teams like Vertex Freight Co.\n");
    expect(out.text).not.toMatch(/\.\./);
    expect(out.text.split("\n\n").length).toBe(3);
  });
});
