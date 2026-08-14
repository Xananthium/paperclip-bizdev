/**
 * The humanity contract: what makes a REACH draft read like a person wrote
 * it, distilled from docs/reach/ into constants and a deterministic lint.
 *
 * The same rules exist in two forms on purpose: STYLE_CONTRACT_PROMPT is
 * shown to the model so it knows the rules, and lintDraft() enforces them in
 * code afterwards — prose prompting alone is never trusted for anything that
 * gates a draft (docs/reach/09_implementation_guide.md, "Do not rely on
 * prose prompting alone").
 *
 * The lint sees ONLY what the model wrote: the subject and the body WITHOUT
 * greeting and footer. Greeting and compliance footer are appended by code
 * (src/drafting/reach-draft.ts) and are never the model's to get wrong.
 */

export const BODY_WORD_MIN = 45;
export const BODY_WORD_MAX = 110;
export const BODY_MIN_PARAGRAPHS = 2;
export const BODY_MAX_PARAGRAPHS = 3;
export const PARAGRAPH_WORD_MAX = 40;
export const SUBJECT_WORD_MIN = 3;
export const SUBJECT_WORD_MAX = 7;

/** Phrases that mark an email as template spam, hype, or manufactured
 * urgency — all banned by docs/reach/04_system_prompt.md:90-97 and
 * 01_methodology.md:161,184-195. Matched case-insensitively. */
export const BANNED_PHRASES: readonly string[] = [
  // canned openers / filler
  "hope this finds you well",
  "hope this email finds you",
  "hope you're doing well",
  "hope you are doing well",
  "i hope you had a great",
  "just checking in",
  "just following up",
  "just reaching out",
  "touching base",
  "bumping this",
  "circle back",
  "quick question",
  "picking your brain",
  // hype
  "exciting",
  "thrilled",
  "revolutionary",
  "game-changer",
  "game changer",
  "cutting-edge",
  "cutting edge",
  "state-of-the-art",
  "state of the art",
  "world-class",
  "best-in-class",
  "next level",
  "take it to the next level",
  "unlock",
  "supercharge",
  // manufactured urgency / scarcity
  "limited time",
  "act now",
  "don't miss",
  "last chance",
  "spots are filling",
  "before it's too late",
  // premature scheduling
  "calendly.com",
  "cal.com/",
  "grab time on my calendar",
  "book a slot",
];

/** At least one of these must appear: the hypothesis has to be visibly
 * tentative (docs/reach/01_methodology.md:51 — "I may be connecting the
 * wrong dots, but…"). Matched case-insensitively. */
export const TENTATIVE_MARKERS: readonly string[] = [
  "may be",
  "might",
  "wonder",
  "wondered",
  "wondering",
  "i may have",
  "i could be wrong",
  "could be off",
  "connecting the wrong dots",
  "not sure",
  "curious whether",
  "curious if",
  "curious how",
  "guessing",
  "it looks like",
  "it seems",
];

export interface LintResult {
  ok: boolean;
  /** Stable machine-readable codes; human detail after a colon. */
  violations: string[];
}

function words(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

function containsEmoji(text: string): boolean {
  return /\p{Extended_Pictographic}/u.test(text);
}

/** Repair paragraph SHAPE without touching a single word.
 *
 * A 42-word paragraph or a wall-of-text single block is a formatting
 * problem, not a writing problem — bouncing the whole draft back to the
 * model over it burns a budgeted call to learn where blank lines go. Code
 * knows where blank lines go: re-flow the sentences (order and content
 * unchanged) into ${BODY_MIN_PARAGRAPHS}-${BODY_MAX_PARAGRAPHS} paragraphs
 * of <= ${PARAGRAPH_WORD_MAX} words.
 *
 * Returns the original body untouched when its shape is already fine, and
 * when re-flowing cannot fix it (a single sentence longer than a paragraph
 * is allowed to be — that IS a writing problem, so it stays with the
 * model). Word-count, tone, and content rules are never repaired here. */
export function repairBodyShape(body: string): string {
  const paragraphs = body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const shapeOk =
    paragraphs.length >= BODY_MIN_PARAGRAPHS &&
    paragraphs.length <= BODY_MAX_PARAGRAPHS &&
    paragraphs.every((p) => words(p).length <= PARAGRAPH_WORD_MAX);
  if (shapeOk) return body;

  const sentences = paragraphs
    .join(" ")
    .split(/(?<=[.!?])\s+/u)
    .map((s) => s.trim())
    .filter(Boolean);
  const counts = sentences.map((s) => words(s).length);
  if (sentences.length < BODY_MIN_PARAGRAPHS) return body; // nothing to split on
  if (counts.some((n) => n > PARAGRAPH_WORD_MAX)) return body; // model's problem

  // Greedy pack, but never let the tail collapse to nothing: leave one
  // sentence per still-unfilled paragraph so the result has at least
  // BODY_MIN_PARAGRAPHS. Greedy also minimizes paragraph count, so if THIS
  // packing needs more than BODY_MAX_PARAGRAPHS, no packing does.
  const packed: string[][] = [[]];
  for (let i = 0; i < sentences.length; i++) {
    const current = packed[packed.length - 1];
    const currentWords = current.reduce((n, s) => n + words(s).length, 0);
    const remainingSentences = sentences.length - i;
    const mustReserve = Math.max(0, BODY_MIN_PARAGRAPHS - packed.length);
    const fits = currentWords + counts[i] <= PARAGRAPH_WORD_MAX;
    if (current.length > 0 && (!fits || remainingSentences <= mustReserve)) {
      packed.push([]);
    }
    packed[packed.length - 1].push(sentences[i]);
  }
  if (packed.length > BODY_MAX_PARAGRAPHS) return body;
  return packed.map((p) => p.join(" ")).join("\n\n");
}

/** Pack-appended banned phrases (config.bannedPhrases). The global
 * BANNED_PHRASES list stays the floor for every vertical — a pack can only
 * ADD phrases (its own vertical's spam tells), never remove or weaken the
 * global set. Packs without the key (the live esports pack) contribute
 * nothing, so linting is byte-identical for them. */
export function packBannedPhrases(packConfig: unknown): string[] {
  const raw = (packConfig as { bannedPhrases?: unknown } | null)?.bannedPhrases;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((p): p is string => typeof p === "string" && p.trim() !== "")
    .map((p) => p.trim().toLowerCase());
}

/** Lint the model-authored parts of a draft against the humanity contract.
 * `body` must be greeting-free and footer-free. `extraBannedPhrases` lets the
 * active pack append (never replace) banned phrases — see packBannedPhrases. */
export function lintDraft(
  subject: string,
  body: string,
  extraBannedPhrases: readonly string[] = [],
): LintResult {
  const violations: string[] = [];
  const lowerBody = body.toLowerCase();
  const lowerSubject = subject.toLowerCase();

  // --- subject ---
  const subjectWords = words(subject);
  if (subjectWords.length < SUBJECT_WORD_MIN || subjectWords.length > SUBJECT_WORD_MAX) {
    violations.push(`subject_word_count: ${subjectWords.length} (want ${SUBJECT_WORD_MIN}-${SUBJECT_WORD_MAX})`);
  }
  if (subject !== lowerSubject) {
    violations.push("subject_not_lowercase");
  }
  if (containsEmoji(subject)) violations.push("subject_emoji");
  if (/[!?]/.test(subject)) violations.push("subject_bait_punctuation");

  // --- body shape ---
  const bodyWords = words(body);
  if (bodyWords.length < BODY_WORD_MIN || bodyWords.length > BODY_WORD_MAX) {
    violations.push(`body_word_count: ${bodyWords.length} (want ${BODY_WORD_MIN}-${BODY_WORD_MAX})`);
  }
  const paragraphs = body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  if (paragraphs.length > BODY_MAX_PARAGRAPHS) {
    violations.push(`body_paragraphs: ${paragraphs.length} (max ${BODY_MAX_PARAGRAPHS})`);
  }
  if (paragraphs.length < BODY_MIN_PARAGRAPHS) {
    violations.push(
      `body_paragraphs_min: ${paragraphs.length} (want ${BODY_MIN_PARAGRAPHS}-${BODY_MAX_PARAGRAPHS} — one block is a wall of text)`,
    );
  }
  for (const [idx, p] of paragraphs.entries()) {
    const n = words(p).length;
    if (n > PARAGRAPH_WORD_MAX) {
      violations.push(`paragraph_word_count: paragraph ${idx + 1} is ${n} words (max ${PARAGRAPH_WORD_MAX})`);
    }
  }

  // --- one real question, nothing else question-shaped ---
  const questionMarks = (body.match(/\?/g) ?? []).length;
  if (questionMarks !== 1) {
    violations.push(`question_count: ${questionMarks} (want exactly 1)`);
  }

  // --- unhurried tone: no exclamation, no emoji ---
  if (body.includes("!")) violations.push("body_exclamation");
  if (containsEmoji(body)) violations.push("body_emoji");

  // --- banned phrases (subject + body): global floor + pack appends ---
  for (const phrase of [...BANNED_PHRASES, ...extraBannedPhrases]) {
    if (lowerBody.includes(phrase) || lowerSubject.includes(phrase)) {
      violations.push(`banned_phrase: ${phrase}`);
    }
  }

  // --- visibly tentative hypothesis ---
  if (!TENTATIVE_MARKERS.some((m) => lowerBody.includes(m))) {
    violations.push("no_tentative_marker");
  }

  // --- no phantom attachments: the mailer sends text+html only, so any
  // draft telling the reader something is "attached" or "enclosed" is
  // promising a document that will never arrive (the Init Esports
  // "attached Email Data Handling Summary" incident, 2026-08-14) ---
  if (/\b(attach(?:ed|ment|ments|ing)?|enclos(?:ed|ing|ure))\b/i.test(body)) {
    violations.push("claims_attachment: emails cannot carry attachments — never reference one");
  }

  // --- the model must not write greeting or compliance parts ---
  if (/^\s*(hi|hello|dear|hey)\b/i.test(body)) violations.push("body_contains_greeting");
  if (/unsubscribe/i.test(body)) violations.push("body_contains_unsubscribe");
  if (/\b(best|regards|sincerely|cheers|thanks),?\s*\n/i.test(body)) {
    violations.push("body_contains_signoff");
  }

  return { ok: violations.length === 0, violations };
}

/** The contract as shown to the model — one source of numbers (the
 * constants above) so prompt and lint can never drift apart. */
export const STYLE_CONTRACT_PROMPT = `WRITING CONTRACT (deterministically enforced after you write — a violation discards the draft):
- Body: ${BODY_WORD_MIN}-${BODY_WORD_MAX} words total — aim for about 75 words; a body under ${BODY_WORD_MIN} words is discarded, so write full sentences, not fragments. Split it into ${BODY_MIN_PARAGRAPHS}-${BODY_MAX_PARAGRAPHS} paragraphs with a blank line between them — never one single block, and no paragraph over ${PARAGRAPH_WORD_MAX} words.
- Structure, one movement per paragraph: (1) one specific, sourced observation about them; (2) a visibly tentative hypothesis (e.g. "I may be connecting the wrong dots, but…") ending in exactly ONE open question worth answering; (3) optionally, a low-pressure invitation they can decline comfortably.
- Use exactly one question mark. No exclamation marks. No emoji.
- Quote or closely paraphrase ONE piece of the supplied evidence — never several, never invented.
- Subject: lowercase, ${SUBJECT_WORD_MIN}-${SUBJECT_WORD_MAX} words, plainly names the issue. No question marks, no bait, no company name.
- Never write: ${BANNED_PHRASES.slice(0, 14).join("; ")} — or anything in that register.
- No hype, no manufactured urgency, no unsupported compliments, no calendar links.
- Do NOT write a greeting line, sign-off, sender name, postal address, or unsubscribe text — those are appended by the system.
- Never say anything is attached or enclosed — this system cannot send attachments, so an "attached" document is a broken promise to the reader.
- Make no claim that is not in the supplied evidence or the approved product facts.`;
