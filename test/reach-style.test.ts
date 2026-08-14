import { describe, expect, it } from "vitest";
import {
  BODY_MAX_PARAGRAPHS,
  BODY_MIN_PARAGRAPHS,
  BODY_WORD_MAX,
  BODY_WORD_MIN,
  PARAGRAPH_WORD_MAX,
  lintDraft,
  packBannedPhrases,
  repairBodyShape,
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

  it("rejects any claim of an attachment — the mailer cannot send one", () => {
    for (const phantom of [
      "the attached one-page spec",
      "I've attached the one-page spec",
      "see the attachment for the one-page spec",
      "the enclosed one-page spec",
    ]) {
      const body = GOOD_BODY.replace("the one-page spec", phantom);
      const result = lintDraft(GOOD_SUBJECT, body);
      expect(
        result.violations.some((v) => v.startsWith("claims_attachment")),
        `expected claims_attachment for: ${phantom}`,
      ).toBe(true);
    }
    // "attack", "attaché-adjacent" prose must not false-positive.
    const clean = lintDraft(GOOD_SUBJECT, GOOD_BODY.replace("grant applications", "attack-plan reviews"));
    expect(clean.violations.some((v) => v.startsWith("claims_attachment"))).toBe(false);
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

describe("repairBodyShape", () => {
  const wordsOf = (t: string) => t.split(/\s+/).filter(Boolean);

  it("leaves a compliant body byte-for-byte untouched", () => {
    expect(repairBodyShape(GOOD_BODY)).toBe(GOOD_BODY);
  });

  it("splits an over-long paragraph at a sentence boundary without changing a word", () => {
    // Two sentences totalling 42 words in ONE paragraph — the exact
    // "42 when the max is 40" failure seen in Approvals.
    const longPara = [
      "Your athletics page announced a brand new esports lab opening this fall and the write-up mentions sim racing twice which caught my attention when I read through it.",
      "It seems the racing seats may still be waiting on the spring budget cycle?",
    ].join(" ");
    expect(wordsOf(longPara).length).toBe(42);
    const body = `${longPara}\n\nWe build simulator bundles for schools and colleges across the region, so if it would help I can send the short spec sheet other athletic directors have used, and if not just say so.`;
    const repaired = repairBodyShape(body);
    expect(repaired).not.toBe(body);
    const paragraphs = repaired.split(/\n\s*\n/);
    for (const p of paragraphs) {
      expect(wordsOf(p).length).toBeLessThanOrEqual(PARAGRAPH_WORD_MAX);
    }
    // Same words in the same order — only blank lines moved.
    expect(wordsOf(repaired)).toEqual(wordsOf(body));
    expect(lintDraft(GOOD_SUBJECT, repaired).violations).not.toContainEqual(
      expect.stringContaining("paragraph_word_count"),
    );
  });

  it("re-flows a wall-of-text single block into the paragraph range", () => {
    const wall = GOOD_BODY.replace(/\n\s*\n/g, " ");
    const repaired = repairBodyShape(wall);
    const paragraphs = repaired.split(/\n\s*\n/);
    expect(paragraphs.length).toBeGreaterThanOrEqual(BODY_MIN_PARAGRAPHS);
    expect(paragraphs.length).toBeLessThanOrEqual(BODY_MAX_PARAGRAPHS);
    expect(wordsOf(repaired)).toEqual(wordsOf(wall));
  });

  it("does not touch a single sentence longer than a paragraph may be", () => {
    const oneLongSentence = Array.from({ length: PARAGRAPH_WORD_MAX + 5 }, (_, i) => `word${i}`).join(" ") + ".";
    expect(repairBodyShape(oneLongSentence)).toBe(oneLongSentence);
  });

  it("never repairs word-count or tone rules — only shape", () => {
    // 42-word paragraph that ALSO has an exclamation mark: shape gets
    // fixed, the tone violation must survive for the lint to catch.
    const body = `${"word ".repeat(41).trim()} end! It seems worth asking?\n\nSecond paragraph here with a handful of words.`;
    const repaired = repairBodyShape(body);
    expect(lintDraft(GOOD_SUBJECT, repaired).violations).toContain("body_exclamation");
  });
});

describe("STYLE_CONTRACT_PROMPT", () => {
  it("quotes the same bounds the lint enforces", () => {
    expect(STYLE_CONTRACT_PROMPT).toContain(`${BODY_WORD_MIN}-${BODY_WORD_MAX} words`);
    expect(STYLE_CONTRACT_PROMPT).toContain(
      `${BODY_MIN_PARAGRAPHS}-${BODY_MAX_PARAGRAPHS} paragraphs`,
    );
    expect(STYLE_CONTRACT_PROMPT).toContain(`over ${PARAGRAPH_WORD_MAX} words`);
  });
});
