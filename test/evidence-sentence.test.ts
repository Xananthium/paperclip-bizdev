/** The evidence sentence — the one line in every email that claims to know
 * something about the recipient.
 *
 * Two properties matter more than anything else here:
 *
 *  1. Every phrasing of a rule asserts the SAME facts. Rotating wording to
 *     avoid looking like a mail merge is fine; rotating into a claim the
 *     signals do not support is a fabrication, and the recipient is the one
 *     who finds out.
 *  2. Selection is stable. A draft regenerated tomorrow must read the same
 *     as the one someone approved today.
 */
import { describe, expect, it } from "vitest";
import { buildEvidenceSentence, EVIDENCE_RULES } from "@/templates/render";

const sig = (key: string) => ({ key, label: key, matchedText: "x" });

describe("rule selection is most-specific first", () => {
  it("owning simulators outranks merely having an esports program", () => {
    const s = buildEvidenceSentence("X College", [sig("esports_program"), sig("simulators_owned")]);
    expect(s).toMatch(/simulator|sim racing hardware|rigs/i);
  });

  it("esports + sim racing beats esports alone", () => {
    const s = buildEvidenceSentence("X College", [sig("esports_program"), sig("sim_racing")]);
    expect(s).toMatch(/sim racing/i);
    expect(s).not.toMatch(/didn't see|couldn't find/i);
  });

  it("esports alone says sim racing was NOT found", () => {
    const s = buildEvidenceSentence("X College", [sig("esports_program")]);
    expect(s).toMatch(/esports/i);
    expect(s).toMatch(/didn't see|couldn't find|without sim racing/i);
  });

  it("falls back to an honest no-evidence sentence", () => {
    const s = buildEvidenceSentence("X College", []);
    expect(s).toMatch(/didn't see|couldn't find|Nothing on/i);
    // It must admit we might be wrong rather than assert an absence.
    expect(s).toMatch(/may have missed|wrong place|got that wrong/i);
  });

  it("uses signals that were previously ignored entirely", () => {
    // stem_cte, grants_funding and nil_mention had no sentence before.
    for (const key of ["stem_cte", "grants_funding", "nil_mention", "league_membership"]) {
      const s = buildEvidenceSentence("X College", [sig(key)]);
      expect(s).not.toMatch(/didn't see an esports or sim racing program yet/);
      expect(s).toContain("X College");
    }
  });
});

describe("every phrasing names the school and stays factual", () => {
  it.each(EVIDENCE_RULES.map((r) => [r.needs.join("+"), r] as const))(
    "%s: all phrasings mention the school",
    (_label, rule) => {
      for (const say of rule.say) {
        expect(say("Kettering University")).toContain("Kettering University");
      }
    },
  );

  it("never claims a program exists when the rule is about its absence", () => {
    const esportsOnly = EVIDENCE_RULES.find((r) => r.needs.join() === "esports_program");
    for (const say of esportsOnly!.say) {
      const text = say("X");
      expect(text).toMatch(/didn't see|couldn't find|without sim racing/i);
    }
  });

  it("never invents a quantity — we know rigs exist, not how many", () => {
    const sims = EVIDENCE_RULES.find((r) => r.needs.join() === "simulators_owned");
    for (const say of sims!.say) {
      expect(say("X")).not.toMatch(/\b\d+\b/);
    }
  });
});

describe("selection is stable and spreads", () => {
  it("returns the same sentence for the same lead every time", () => {
    const args = ["X College", [sig("esports_program")]] as const;
    const first = buildEvidenceSentence(args[0], [...args[1]], "lead-abc");
    for (let i = 0; i < 20; i++) {
      expect(buildEvidenceSentence(args[0], [...args[1]], "lead-abc")).toBe(first);
    }
  });

  it("uses more than one phrasing across many leads", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 60; i++) {
      seen.add(buildEvidenceSentence("X College", [sig("esports_program")], `lead-${i}`));
    }
    expect(seen.size).toBeGreaterThan(1);
  });
});
