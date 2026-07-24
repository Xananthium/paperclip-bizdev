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

function textToHtml(text: string): string {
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

export function renderTemplate(input: RenderInput): RenderResult {
  const subjectFill = fill(input.subjectTemplate, input.slots);
  const bodyFill = fill(input.bodyTemplate, input.slots);

  const missing = new Set<string>([...subjectFill.missing, ...bodyFill.missing]);
  for (const required of input.requiredSlots) {
    if (!(required in input.slots) || input.slots[required] === "") {
      missing.add(required);
    }
  }

  return {
    ok: missing.size === 0,
    subject: subjectFill.out,
    text: bodyFill.out,
    html: textToHtml(bodyFill.out),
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
export function buildEvidenceSentence(
  schoolName: string,
  breakdown: { key: string; label: string; matchedText: string }[],
): string {
  const esports = breakdown.find((b) => b.key === "esports_program");
  const racing = breakdown.find((b) => b.key === "sim_racing");
  const league = breakdown.find((b) => b.key === "league_membership");

  if (racing && esports) {
    return `I saw that ${schoolName} already runs an esports program and even mentions sim racing.`;
  }
  if (esports && league) {
    return `I noticed ${schoolName}'s esports program competes in a league, but I didn't see sim racing mentioned yet.`;
  }
  if (esports) {
    return `I noticed ${schoolName} has an esports program, but I didn't see any mention of sim racing yet.`;
  }
  return `I was reading about ${schoolName} and didn't see an esports or sim racing program yet — though I may have missed it.`;
}
