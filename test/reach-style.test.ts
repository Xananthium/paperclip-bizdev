import { describe, expect, it } from "vitest";
import {
  BODY_MAX_PARAGRAPHS,
  BODY_MIN_PARAGRAPHS,
  BODY_WORD_MAX,
  BODY_WORD_MIN,
  PARAGRAPH_WORD_MAX,
  lintDraft,
  packBannedPhrases,
  STYLE_CONTRACT_PROMPT,
} from "@/drafting/style";

/** A draft that honors the whole contract — the baseline every negative
 * case below mutates one rule at a time. One movement per paragraph:
 * observation, hypothesis + question, invitation. */
const GOOD_SUBJECT = "sim racing in the new lab";
const GOOD_BODY = [
  "Your athletics page announced an esports lab opening this fall, and the write-up mentions sim racing twice.",
  "I may be connecting the wrong dots, but it made me wonder whether racing seats made the lab plan or are still waiting on the spring budget?",
  "We build full-motion simulator bundles for schools. If it would help, I can send the one-page spec other athletic directors have used for grant applications — and if this is off target for you, happy to be corrected.",
].join("\n\n");

describe("lintDraft", () => {
  it("passes a draft that honors the contract", () => {
    const result = lintDraft(GOOD_SUBJECT, GOOD_BODY);
    expect(result.violations).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("the good body actually sits inside the word bounds", () => {
    const count = GOOD_BODY.split(/\s+/).filter(Boolean).length;
    expect(count).toBeGreaterThanOrEqual(BODY_WORD_MIN);
    expect(count).toBeLessThanOrEqual(BODY_WORD_MAX);
  });

  it("rejects a too-short body", () => {
    const result = lintDraft(GOOD_SUBJECT, "Too short. I may be wrong, but is this interesting?");
    expect(result.ok).toBe(false);
    expect(result.violations.some((v) => v.startsWith("body_word_count"))).toBe(true);
  });

  it("rejects a body that runs long", () => {
    const padding = Array(BODY_WORD_MAX + 20).fill("word").join(" ");
    const result = lintDraft(GOOD_SUBJECT, `${padding} I may be wrong, but is this interesting?`);
    expect(result.violations.some((v) => v.startsWith("body_word_count"))).toBe(true);
  });

  it("rejects a single-paragraph wall of text even inside the word budget", () => {
    // The runaway-paragraph failure seen in production: observation,
    // hypothesis, and question all crammed into one block.
    const wall = GOOD_BODY.split(/\n\s*\n/).join(" ");
    const result = lintDraft(GOOD_SUBJECT, wall);
    expect(result.ok).toBe(false);
    expect(result.violations.some((v) => v.startsWith("body_paragraphs_min"))).toBe(true);
  });

  it("rejects any individual paragraph over the per-paragraph cap", () => {
    const long = Array(PARAGRAPH_WORD_MAX + 5).fill("word").join(" ");
    const body = `${long}\n\nI may be wrong, but is a shorter note welcome?`;
    const result = lintDraft(GOOD_SUBJECT, body);
    expect(result.violations.some((v) => v.startsWith("paragraph_word_count: paragraph 1"))).toBe(true);
  });

  it("rejects zero questions and multiple questions", () => {
    const none = lintDraft(GOOD_SUBJECT, GOOD_BODY.replace("?", "."));
    expect(none.violations.some((v) => v.startsWith("question_count: 0"))).toBe(true);

    const two = lintDraft(GOOD_SUBJECT, `${GOOD_BODY} Also, what is your budget?`);
    expect(two.violations.some((v) => v.startsWith("question_count: 2"))).toBe(true);
  });

  it("rejects hype punctuation and emoji", () => {
    const bang = lintDraft(GOOD_SUBJECT, GOOD_BODY.replace("corrected.", "corrected!"));
    expect(bang.violations).toContain("body_exclamation");

    const emoji = lintDraft(GOOD_SUBJECT, GOOD_BODY.replace("corrected.", "corrected. 🏎️"));
    expect(emoji.violations).toContain("body_emoji");
  });

  it("rejects banned phrases case-insensitively", () => {
    const result = lintDraft(GOOD_SUBJECT, GOOD_BODY.replace("We build", "Just Checking In — we build"));
    expect(result.violations.some((v) => v.includes("just checking in"))).toBe(true);
  });

  it("requires a visibly tentative hypothesis", () => {
    const confident = GOOD_BODY.replace(
      "I may be connecting the wrong dots, but it made me wonder whether",
      "Clearly you need to know if",
    );
    const result = lintDraft(GOOD_SUBJECT, confident);
    expect(result.violations).toContain("no_tentative_marker");
  });

  it("rejects subjects that are uppercase, bait, or the wrong size", () => {
    expect(lintDraft("Sim Racing In The New Lab", GOOD_BODY).violations).toContain("subject_not_lowercase");
    expect(lintDraft("quick one?", GOOD_BODY).violations).toContain("subject_bait_punctuation");
    expect(
      lintDraft("lab", GOOD_BODY).violations.some((v) => v.startsWith("subject_word_count")),
    ).toBe(true);
    expect(
      lintDraft("a very long subject line that keeps going and going", GOOD_BODY).violations.some((v) =>
        v.startsWith("subject_word_count"),
      ),
    ).toBe(true);
  });

  it("rejects model-written greetings, sign-offs, and compliance text", () => {
    expect(lintDraft(GOOD_SUBJECT, `Hi Jordan,\n\n${GOOD_BODY}`).violations).toContain("body_contains_greeting");
    expect(lintDraft(GOOD_SUBJECT, `${GOOD_BODY}\n\nBest,\nAlex`).violations).toContain("body_contains_signoff");
    expect(lintDraft(GOOD_SUBJECT, `${GOOD_BODY} You can unsubscribe anytime.`).violations).toContain(
      "body_contains_unsubscribe",
    );
  });
});

describe("pack-appended banned phrases", () => {
  it("a pack phrase flags a draft that the global list allows", () => {
    const body = GOOD_BODY.replace("racing seats", "synergy platforms");
    expect(lintDraft(GOOD_SUBJECT, body).ok).toBe(true);
    const result = lintDraft(GOOD_SUBJECT, body, ["synergy platforms"]);
    expect(result.ok).toBe(false);
    expect(result.violations).toContain("banned_phrase: synergy platforms");
  });

  it("the global list stays the floor — a pack can only append, never remove", () => {
    const hyped = `${GOOD_BODY.replace("racing seats", "exciting seats")}`;
    // "exciting" is globally banned; passing pack phrases must not unban it.
    expect(lintDraft(GOOD_SUBJECT, hyped, ["something else"]).violations).toContain(
      "banned_phrase: exciting",
    );
  });

  it("packBannedPhrases reads config.bannedPhrases and normalizes casing", () => {
    expect(packBannedPhrases({ bannedPhrases: ["Synergy", "  Circle The Wagons "] })).toEqual([
      "synergy",
      "circle the wagons",
    ]);
  });

  it("is empty for packs without the key (the live esports pack)", () => {
    expect(packBannedPhrases({})).toEqual([]);
    expect(packBannedPhrases(null)).toEqual([]);
    expect(packBannedPhrases({ bannedPhrases: "not-an-array" })).toEqual([]);
  });
});

describe("STYLE_CONTRACT_PROMPT", () => {
  it("quotes the same bounds the lint enforces", () => {
    expect(STYLE_CONTRACT_PROMPT).toContain(`${BODY_WORD_MIN}-${BODY_WORD_MAX} words`);
    expect(STYLE_CONTRACT_PROMPT).toContain(
      `${BODY_MIN_PARAGRAPHS}-${BODY_MAX_PARAGRAPHS} short paragraphs`,
    );
    expect(STYLE_CONTRACT_PROMPT).toContain(`under ${PARAGRAPH_WORD_MAX} words`);
  });
});
