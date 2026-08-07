import { pickFor } from "./variants";

/** Deterministic email templating: {{slot}} substitution from structured
 * research data. No LLM prose — "personalization" is real data in real
 * sentences. Rendering FAILS (returns missing slots) rather than sending a
 * template with holes. */

export interface RenderInput {
  subjectTemplate: string;
  bodyTemplate: string;
  requiredSlots: string[];
  slots: Record<string, string>;
}

export interface RenderResult {
  ok: boolean;
  subject: string;
  text: string;
  html: string;
  missingSlots: string[];
}

const SLOT_RE = /\{\{\s*([a-z0-9_]+)\s*\}\}/gi;

function fill(template: string, slots: Record<string, string>): {
  out: string;
  missing: Set<string>;
} {
  const missing = new Set<string>();
  const out = template.replace(SLOT_RE, (_, name: string) => {
    const value = slots[name];
    if (value === undefined || value === "") {
      missing.add(name);
      return `{{${name}}}`;
    }
    return value;
  });
  return { out, missing };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Canonical plain-text → email HTML. Exported so the REACH drafter (and
 * eventually the duplicated copies in the compose/batch routes) share one
 * implementation. */
export function textToHtml(text: string): string {
  const paragraphs = text.split(/\n{2,}/).map((p) => {
    const withBreaks = escapeHtml(p).replace(/\n/g, "<br/>");
    // Linkify bare URLs (unsubscribe link etc.)
    const linked = withBreaks.replace(
      /(https?:\/\/[^\s<]+)/g,
      '<a href="$1">$1</a>',
    );
    return `<p>${linked}</p>`;
  });
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#222">${paragraphs.join("")}</div>`;
}

/** Post-fill punctuation cleanup. Slot values ending in punctuation meeting
 * template punctuation produce artifacts a human writer never would —
 * "teams like Vertex Freight Co.." being the live-caught case. Horizontal
 * whitespace only: paragraph breaks are layout, not prose. Ellipses ("...")
 * are left alone. */
export function normalizeSentence(s: string): string {
  return s
    .replace(/[ \t]+([.,!?;:])/g, "$1") // no space before punctuation
    .replace(/\.{4,}/g, "...") // runaway dots → ellipsis
    .replace(/(?<!\.)\.\.(?!\.)/g, ".") // exactly two dots → one ("Co..")
    .replace(/([!?])\./g, "$1") // "?." → "?"
    .replace(/,+\./g, ".") // ",." → "."
    .replace(/ {2,}/g, " ")
    .trim();
}

export function renderTemplate(input: RenderInput): RenderResult {
  const subjectFill = fill(input.subjectTemplate, input.slots);
  const bodyFill = fill(input.bodyTemplate, input.slots);

  const missing = new Set<string>([...subjectFill.missing, ...bodyFill.missing]);
  for (const required of input.requiredSlots) {
    if (!(required in input.slots) || input.slots[required] === "") {
      missing.add(required);
    }
  }

  const subject = normalizeSentence(subjectFill.out);
  const text = bodyFill.out
    .split("\n")
    .map((line) => normalizeSentence(line))
    .join("\n");

  return {
    ok: missing.size === 0,
    subject,
    text,
    html: textToHtml(text),
    missingSlots: Array.from(missing),
  };
}

/** Build the evidence sentence slot from a lead's top score-breakdown rows —
 * the deterministic heart of "personalization". This is the Observation step
 * of REACH (Research -> relevance Hypothesis -> open question -> autonomy-
 * supportive invitation): a plain statement of a scraped signal, with no
 * hypothesis, no flattery, and no unsupported claim folded in. The
 * hypothesis, question, and invitation live in the template body around
 * this sentence. */
export interface EvidenceRule {
  /** Signal keys that must ALL be present for this rule to fire. */
  needs: string[];
  /** Interchangeable phrasings. Every one must assert exactly the same
   * facts — only the wording differs. A variant that adds a claim the
   * signals do not support is a fabrication with extra steps. */
  say: ((school: string) => string)[];
}

/** Ordered most-specific first: the first rule whose signals are all present
 * wins, so a school that owns simulators is not described merely as "has an
 * esports program".
 *
 * Every sentence states ONLY what its signals prove. `simulators_owned`
 * means the site mentions owning rigs; it does not mean we know how many,
 * so no sentence says so. */
export const EVIDENCE_RULES: EvidenceRule[] = [
  {
    needs: ["simulators_owned"],
    say: [
      (s) => `I saw that ${s} already has racing simulators on site.`,
      (s) => `It looks like ${s} already runs sim racing hardware.`,
      (s) => `I noticed ${s} mentions having simulator rigs already.`,
    ],
  },
  {
    needs: ["esports_program", "sim_racing"],
    say: [
      (s) => `I saw that ${s} already runs an esports program and even mentions sim racing.`,
      (s) => `${s}'s esports program already mentions sim racing, which puts you ahead of most.`,
      (s) => `I noticed sim racing comes up alongside ${s}'s esports program.`,
    ],
  },
  {
    needs: ["esports_program", "grants_funding"],
    say: [
      (s) => `I noticed ${s} has an esports program and has been working with grant or technology funding.`,
      (s) => `${s}'s esports program came up alongside a mention of grant funding.`,
    ],
  },
  {
    needs: ["esports_program", "league_membership"],
    say: [
      (s) => `I noticed ${s}'s esports program competes in a league, but I didn't see sim racing mentioned yet.`,
      (s) => `${s} competes in an esports league — I didn't see sim racing in the lineup though.`,
      (s) => `I saw ${s} fields an esports team in league play, without sim racing so far.`,
    ],
  },
  {
    needs: ["esports_program", "ea_titles"],
    say: [
      (s) => `I noticed ${s}'s esports program lists racing titles, though not sim racing specifically.`,
      (s) => `Racing games come up on ${s}'s esports pages, but I didn't see sim racing itself.`,
    ],
  },
  {
    needs: ["esports_program"],
    say: [
      (s) => `I noticed ${s} has an esports program, but I didn't see any mention of sim racing yet.`,
      (s) => `${s} runs an esports program — I couldn't find sim racing in it though.`,
      (s) => `I came across ${s}'s esports program and didn't see sim racing alongside it.`,
    ],
  },
  {
    needs: ["stem_cte", "grants_funding"],
    say: [
      (s) => `I noticed ${s} runs STEM/CTE programming and has mentioned grant or technology funding.`,
      (s) => `${s}'s STEM and career-tech pages came up alongside grant funding.`,
    ],
  },
  {
    needs: ["stem_cte"],
    say: [
      (s) => `I noticed ${s} runs STEM or career-tech programming, though I didn't see esports alongside it.`,
      (s) => `${s}'s STEM/CTE side stood out — I didn't see an esports program next to it.`,
    ],
  },
  {
    needs: ["grants_funding"],
    say: [
      (s) => `I noticed ${s} has mentioned grant or technology funding recently.`,
      (s) => `Grant and technology funding came up on ${s}'s site.`,
    ],
  },
  {
    needs: ["nil_mention"],
    say: [
      (s) => `I noticed ${s} has been expanding on the athletics side.`,
      (s) => `${s}'s athletics pages suggest the programme is growing.`,
    ],
  },
  {
    needs: ["league_membership"],
    say: [
      (s) => `I saw ${s} takes part in collegiate league play.`,
      (s) => `${s} came up in a collegiate league roster.`,
    ],
  },
];

/** A detected signal as the evidence ladder sees it. `evidencePhrase(s)` and
 * `weight` come from signal_defs — the live esports pack authors none of
 * them, so its leads never enter the pack-authored ladder. */
export interface EvidenceSignal {
  key: string;
  label: string;
  matchedText: string;
  /** Pack-authored observation sentence/fragment (signal_defs.evidence_phrase). */
  evidencePhrase?: string | null;
  /** 2-3 interchangeable wordings of the same observation; the seed picks one
   * stably per lead (anti-mail-merge). Falls back to evidencePhrase. */
  evidencePhrases?: string[] | null;
  /** Scoring weight — used to pick the STRONGEST signal, not DB order. */
  weight?: number | null;
  /** Last sighting — REACH annotates evidence age from it. */
  detectedAt?: Date | string | null;
}

/** Clip scraped text for quoting: collapse whitespace, cut at a word
 * boundary, drop trailing punctuation so the quote composes cleanly. */
function clipQuote(text: string, max = 90): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat.replace(/[.,;:!?]+$/, "");
  const cut = flat.slice(0, max);
  const atWord = cut.slice(0, cut.lastIndexOf(" ") > 40 ? cut.lastIndexOf(" ") : max);
  return `${atWord.replace(/[.,;:!?]+$/, "")}…`;
}

/** Said when nothing was detected. Deliberately admits the limits of what we
 * looked at — claiming to have researched a school we could barely read is
 * the fastest way to get caught out in a reply. */
const NO_EVIDENCE: ((school: string) => string)[] = [
  (s) => `I was reading about ${s} and didn't see an esports or sim racing program yet — though I may have missed it.`,
  (s) => `I couldn't find an esports or sim racing program at ${s}, but I may well have looked in the wrong place.`,
  (s) => `Nothing on ${s}'s site pointed to esports or sim racing — tell me if I've got that wrong.`,
];

/** Build the evidence sentence slot from a lead's detected signals — the
 * deterministic heart of "personalization". This is the Observation step of
 * REACH (Research -> relevance Hypothesis -> open question -> autonomy-
 * supportive invitation): a plain statement of a scraped signal, with no
 * hypothesis, no flattery, and no unsupported claim folded in. The
 * hypothesis, question, and invitation live in the template body around
 * this sentence.
 *
 * `seed` (the lead id) picks between interchangeable phrasings so a hundred
 * emails do not share one sentence verbatim. Same seed, same sentence —
 * always.
 *
 * Ladder: curated rule sentence → pack-authored evidencePhrase on the
 * strongest (weight-sorted) signal → quoted clipped matchedText → neutral.
 * The phrase tier keys off signal_defs.evidence_phrase(s), which only new
 * packs author; the quote/neutral tiers key off the pack-config opt-in
 * markers (lanes/sequence/productTruth). The live esports pack sets none of
 * these, so its leads keep today's rule/NO_EVIDENCE output verbatim.
 */
export function buildEvidenceSentence(
  schoolName: string,
  breakdown: EvidenceSignal[],
  seed = "",
  packConfig?: unknown,
): string {
  const present = new Set(breakdown.map((b) => b.key));
  const rule = EVIDENCE_RULES.find((r) => r.needs.every((k) => present.has(k)));
  if (rule) {
    const chosen = pickFor(seed, rule.say, "evidence") ?? rule.say[0];
    return chosen(schoolName);
  }

  // --- generic ladder: any custom vertical. STRONGEST signal first (by
  // scoring weight, not DB order), then the best available phrasing:
  //   1. pack-authored evidencePhrase (full sentence with {{client_name}},
  //      or a fragment composed into a sentence)
  //   2. quote of the stored matchedText, clipped at a word boundary
  //   3. neutral opener — never the raw lowercased label ("I noticed
  //      opening a new warehouse"). ---
  const strongest = [...breakdown].sort(
    (a, b) => (b.weight ?? 0) - (a.weight ?? 0),
  );
  for (const sig of strongest) {
    const options = (sig.evidencePhrases ?? []).map((p) => p.trim()).filter(Boolean);
    if (sig.evidencePhrase?.trim()) options.push(sig.evidencePhrase.trim());
    const phrase = seed ? pickFor(seed, options, "evidence") : options[0];
    if (!phrase) continue;
    const sentence = phrase.includes("{{client_name}}")
      ? phrase.replaceAll("{{client_name}}", schoolName)
      : `I came across ${schoolName} and noticed ${phrase}`;
    return normalizeSentence(/[.!?]$/.test(sentence) ? sentence : `${sentence}.`);
  }
  if (packUsesEvidenceLadder(packConfig)) {
    const quotable = strongest.find((s) => s.matchedText && s.matchedText.trim().length >= 12);
    if (quotable) {
      return normalizeSentence(
        `I came across ${schoolName} and noticed the mention of "${clipQuote(quotable.matchedText)}" on your site.`,
      );
    }
    return `I came across ${schoolName} recently and wanted to reach out.`;
  }

  const chosen = pickFor(seed, NO_EVIDENCE, "evidence") ?? NO_EVIDENCE[0];
  return chosen(schoolName);
}

/** Has this pack opted into the pack-driven outreach features? Keys off
 * config fields only new packs set (the live esports pack sets none), so the
 * quote/neutral evidence tiers can never change a legacy pack's drafts. */
export function packUsesEvidenceLadder(packConfig: unknown): boolean {
  const c = (packConfig ?? {}) as {
    lanes?: unknown[];
    sequence?: unknown;
    productTruth?: unknown;
  };
  return Boolean((c.lanes?.length ?? 0) > 0 || c.sequence || c.productTruth);
}
