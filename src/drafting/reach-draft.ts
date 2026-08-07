/**
 * REACH drafting: an LLM writes the observation → hypothesis → question →
 * invitation core of a first-touch email from REAL evidence objects, and
 * code does everything compliance-shaped around it.
 *
 * Division of labor (docs/reach/09_implementation_guide.md — "code and CRM
 * rules enforce; the model generates"):
 *   - model: subject + body core, from supplied evidence only
 *   - code:  greeting (resolveGreetingName via buildSlots), footer
 *            (sign-off, postal address, unsubscribe URL — identical shape to
 *            the template FOOTER), lint (src/drafting/style.ts), judge
 *            (src/drafting/reach-judge.ts), budget/meter (adapters/ai/tenant)
 *
 * Every failure returns { ok: false, reason } so the pipeline can fall back
 * to the deterministic template path and record why. Nothing here throws on
 * provider misbehavior.
 */
import { z } from "zod";
import type { ReachMeta, TenantSettings } from "@/db/schema";
import { generateForTenant } from "@/adapters/ai/tenant";
import { buildReachSystemPrompt, type ReachBrief } from "@/agent/reach-system-prompt";
import { allowedClaims, productTruthOf } from "@/templates/product-truth";
import { textToHtml } from "@/templates/render";
import { buildSlots, type SlotInputs } from "@/templates/slots";
import { lintDraft, packBannedPhrases, repairBodyShape, STYLE_CONTRACT_PROMPT } from "./style";
import { judgeReachDraft } from "./reach-judge";

export interface EvidenceObject {
  id: string;
  kind: "signal" | "research_summary" | "note" | "account_fact" | "contact_fact" | "product_fact";
  text: string;
  sourceUrl?: string;
}

export type ReachFallbackReason =
  | "no_evidence"
  | "generation_failed"
  | "bad_json"
  | "lint_failed"
  | "judge_failed"
  | "judge_unavailable";

export type ReachDraftResult =
  | { ok: true; subject: string; bodyText: string; bodyHtml: string; meta: ReachMeta }
  | { ok: false; reason: ReachFallbackReason; detail?: string };

export interface ReachDraftInputs extends SlotInputs {
  tenant: SlotInputs["tenant"] & { id: string; settings: TenantSettings };
  school: SlotInputs["school"] & {
    type: string;
    city?: string | null;
    state?: string | null;
  };
  lead: SlotInputs["lead"] & { summary?: string | null; score?: number | null };
  /** Bodies of human notes on the lead, newest first. */
  noteBodies?: string[];
}

/** Evidence older than this gets an explicit STALE warning in the prompt —
 * without it, neither the model nor the judge can see that a quote is two
 * years old (the STALE_RESEARCH failure the rubric names), because
 * matchedText carries no date. Re-detection refreshes detectedAt, so a
 * fresh crawl clears the flag. */
export const STALE_EVIDENCE_DAYS = 180;

function evidenceAgeNote(detectedAt: Date | string | null | undefined): string {
  if (!detectedAt) return "";
  const at = detectedAt instanceof Date ? detectedAt : new Date(detectedAt);
  if (Number.isNaN(at.getTime())) return "";
  const ageDays = Math.max(0, Math.floor((Date.now() - at.getTime()) / 86_400_000));
  if (ageDays > STALE_EVIDENCE_DAYS) {
    return ` (observed ${ageDays} days ago — STALE, may no longer be true; do not present as current)`;
  }
  return ` (observed ${ageDays} days ago)`;
}

/** Discrete, addressable evidence — the model cites these ids back in
 * `evidence_used`, which is what makes the Approvals rationale checkable. */
export function buildEvidenceObjects(input: ReachDraftInputs): EvidenceObject[] {
  const out: EvidenceObject[] = [];

  const seen = new Set<string>();
  let i = 0;
  for (const s of input.detectedSignals) {
    const sig = s as {
      key: string;
      label: string;
      matchedText: string;
      sourceUrl?: string;
      detectedAt?: Date | string | null;
    };
    const dedupe = `${sig.key}:${sig.matchedText}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    i += 1;
    out.push({
      id: `signal_${i}`,
      kind: "signal",
      text: `${sig.label} — their site says: "${sig.matchedText.trim()}"${evidenceAgeNote(sig.detectedAt)}`,
      sourceUrl: sig.sourceUrl,
    });
  }

  if (input.lead.summary) {
    out.push({ id: "research_summary", kind: "research_summary", text: input.lead.summary });
  }

  for (const [idx, body] of (input.noteBodies ?? []).entries()) {
    out.push({ id: `note_${idx + 1}`, kind: "note", text: body });
  }

  const place = [input.school.city, input.school.state].filter(Boolean).join(", ");
  out.push({
    id: "account_fact",
    kind: "account_fact",
    text: `${input.school.name} is a ${input.school.type === "high_school" ? "high school" : "college"}${place ? ` in ${place}` : ""}.`,
  });

  if (input.contact.name || input.contact.title) {
    out.push({
      id: "contact_fact",
      kind: "contact_fact",
      text: `The recipient is ${input.contact.name ?? "unnamed"}${input.contact.title ? `, ${input.contact.title}` : ""}.`,
    });
  }

  // Approved product facts, injected as first-class evidence objects — the
  // prompt's "make no claim not in the supplied evidence or the approved
  // product facts" becomes literally checkable: only claims that survive the
  // pack's own product-truth gate (status + expiry + task) ever reach the
  // model, and everything else simply does not exist as far as it knows.
  // Packs without config.productTruth (the live esports pack) inject nothing.
  for (const claim of allowedClaims(productTruthOf(input.pack?.config ?? null), "outreach")) {
    out.push({ id: `claim_${claim.id}`, kind: "product_fact", text: claim.text });
  }

  return out;
}

const draftResponseSchema = z.object({
  subject: z.string().min(1).max(120),
  body: z.string().min(1).max(2000),
  evidence_used: z.array(z.string()).max(10).default([]),
  claim_flags: z.array(z.string()).max(10).default([]),
  rationale: z.string().max(1000).default(""),
  follow_up_condition: z.string().max(500).default(""),
});

/** Models love fencing JSON no matter the instructions. */
export function extractJson(text: string): unknown | null {
  const stripped = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = stripped.indexOf("{");
  const end = stripped.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(stripped.slice(start, end + 1));
  } catch {
    return null;
  }
}

function buildPrompt(input: ReachDraftInputs, evidence: EvidenceObject[]): string {
  const evidenceBlock = evidence
    .map((e) => `- [${e.id}] (${e.kind}${e.sourceUrl ? `, source: ${e.sourceUrl}` : ""}) ${e.text}`)
    .join("\n");

  return `Task mode: OUTREACH_DRAFT — first-touch email (sequence step 1).

EVIDENCE OBJECTS (the ONLY facts you may use about this prospect; cite ids):
${evidenceBlock}

${STYLE_CONTRACT_PROMPT}

Write the email core for this prospect now.

Respond with ONLY a JSON object, no prose around it:
{
  "subject": "…",                     // 3-7 lowercase words
  "body": "observation paragraph, two full sentences\\n\\ntentative hypothesis, two sentences, ending in the one question\\n\\noptional invitation they can decline comfortably",  // greeting-free, footer-free core; \\n\\n between paragraphs; 45-110 words total
  "evidence_used": ["signal_1"],    // ids of evidence objects you actually used
  "claim_flags": [],                // any claim a human should verify before approving
  "rationale": "one or two sentences on why this angle for this prospect",
  "follow_up_condition": "when a follow-up would be warranted"
}`;
}

export async function produceReachDraft(input: ReachDraftInputs): Promise<ReachDraftResult> {
  // Pack-authored vertical brief. When absent (the live esports pack), the
  // system prompt — including the "**our team**" seller identity — stays
  // byte-identical to the pre-pack REACH_SYSTEM_PROMPT.
  const reachBrief = ((input.pack?.config ?? {}) as { reachBrief?: Partial<ReachBrief> }).reachBrief;
  const evidence = buildEvidenceObjects(input);
  // An email with nothing real to observe cannot pass the contract's
  // "one sourced observation" rule — don't spend a model call finding out.
  if (!evidence.some((e) => e.kind === "signal" || e.kind === "research_summary")) {
    return { ok: false, reason: "no_evidence" };
  }

  // Two attempts at the write→parse→lint stage: the second gets the first
  // attempt's violations quoted back. One retry roughly halves the fallback
  // rate on smaller models and costs one extra budgeted call at worst.
  let draft: z.infer<typeof draftResponseSchema> | null = null;
  let lastFailure: { reason: "generation_failed" | "bad_json" | "lint_failed"; detail?: string } = {
    reason: "generation_failed",
  };
  for (let attempt = 0; attempt < 2 && !draft; attempt++) {
    const retryNote =
      attempt > 0
        ? `\n\nYour previous attempt was rejected by the deterministic checker: ${lastFailure.detail ?? lastFailure.reason}. Fix exactly those problems and answer again with ONLY the JSON object.`
        : "";
    const generated = await generateForTenant(input.tenant, {
      system: buildReachSystemPrompt(
        reachBrief,
        reachBrief ? input.tenant.branding.productName : undefined,
      ),
      prompt: buildPrompt(input, evidence) + retryNote,
      // Generous on purpose: reasoning models (local GLM, R1-style free-tier
      // models) spend tokens thinking before the JSON appears in `content`.
      maxTokens: 4096,
      temperature: 0.7,
    });
    if (!generated.ok) {
      lastFailure = {
        reason: "generation_failed",
        detail: `${generated.reason}${generated.detail ? `: ${generated.detail}` : ""}`,
      };
      // A provider that couldn't answer now won't answer better in two
      // seconds — and budget_exhausted must not trigger a second spend.
      break;
    }

    const parsed = draftResponseSchema.safeParse(extractJson(generated.text));
    if (!parsed.success) {
      lastFailure = { reason: "bad_json", detail: parsed.error.issues[0]?.message };
      continue;
    }
    // Normalize what code can fix losslessly instead of bouncing the draft:
    // the contract wants lowercase subjects, and casing carries no meaning
    // the model needs to defend.
    const candidate = {
      ...parsed.data,
      subject: parsed.data.subject.trim().toLowerCase(),
      body: repairBodyShape(parsed.data.body.trim()),
    };

    const lint = lintDraft(
      candidate.subject,
      candidate.body,
      packBannedPhrases(input.pack?.config ?? null),
    );
    if (!lint.ok) {
      lastFailure = { reason: "lint_failed", detail: lint.violations.join("; ") };
      continue;
    }
    draft = candidate;
  }
  if (!draft) return { ok: false, ...lastFailure };

  const judgeAudience = (reachBrief as { judgeAudience?: string } | undefined)?.judgeAudience;
  const judge = await judgeReachDraft(input.tenant, {
    subject: draft.subject,
    body: draft.body,
    evidence,
  }, judgeAudience);
  if (!judge.ok) {
    return { ok: false, reason: "judge_unavailable", detail: judge.detail };
  }
  if (!judge.result.pass) {
    return {
      ok: false,
      reason: "judge_failed",
      detail: `scored ${judge.result.total}/40`,
    };
  }

  // Deterministic assembly — greeting and footer are the same code paths and
  // the same shapes the template pipeline uses, so compliance can't drift.
  const slots = buildSlots(input);
  const bodyText =
    `${slots.contact_greeting},\n\n${draft.body.trim()}\n\n${slots.sender_signoff}` +
    `\n\n—\nIf you'd rather not hear from me:\n${slots.unsubscribe_url}\n${slots.sender_postal_address}`;

  const modelName = input.tenant.settings.aiModel ?? input.tenant.settings.aiProvider ?? "unknown";
  return {
    ok: true,
    subject: draft.subject,
    bodyText,
    bodyHtml: textToHtml(bodyText),
    meta: {
      model: modelName,
      evidenceUsed: draft.evidence_used,
      claimFlags: draft.claim_flags,
      rationale: draft.rationale,
      followUpCondition: draft.follow_up_condition,
      judge: judge.result,
    },
  };
}
