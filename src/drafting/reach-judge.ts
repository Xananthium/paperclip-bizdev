/**
 * The judge pass: a second, independent model call scores a REACH draft
 * against the 10-dimension outreach rubric from
 * docs/reach/06_scoring_rubrics.md before it may enter the approvals queue.
 *
 * Pass bar (verbatim from the rubric): total >= 32/40, no dimension at 0,
 * claim accuracy >= 3, autonomy >= 3. The threshold arithmetic runs HERE in
 * code — the judge model reports scores, it does not get to declare "pass".
 */
import { z } from "zod";
import type { TenantSettings } from "@/db/schema";
import { generateForTenant } from "@/adapters/ai/tenant";
import { extractJson, type EvidenceObject } from "./reach-draft";

export const JUDGE_DIMENSIONS = [
  "message_job",
  "observation",
  "tentative_hypothesis",
  "question_quality",
  "value_restraint",
  "natural_voice",
  "autonomy",
  "claim_accuracy",
  "channel_fit",
  "length_load",
] as const;

export type JudgeDimension = (typeof JUDGE_DIMENSIONS)[number];

export interface JudgeOutcome {
  total: number;
  scores: Record<string, number>;
  pass: boolean;
}

export type JudgeResult =
  | { ok: true; result: JudgeOutcome }
  | { ok: false; detail?: string };

const scoreSchema = z.object(
  Object.fromEntries(JUDGE_DIMENSIONS.map((d) => [d, z.number().int().min(0).max(4)])) as Record<
    JudgeDimension,
    z.ZodNumber
  >,
);

export function evaluateScores(scores: Record<JudgeDimension, number>): JudgeOutcome {
  const total = JUDGE_DIMENSIONS.reduce((sum, d) => sum + scores[d], 0);
  const pass =
    total >= 32 &&
    JUDGE_DIMENSIONS.every((d) => scores[d] > 0) &&
    scores.claim_accuracy >= 3 &&
    scores.autonomy >= 3;
  return { total, scores, pass };
}

const JUDGE_SYSTEM = `You are a strict outreach-quality judge. You score cold-email drafts against a fixed rubric. You are not the author and you do not rewrite. Do not reward persuasiveness that comes at the cost of truthfulness, respect, or fit-awareness. Score harshly: 4 is rare, 3 is good, 2 is mediocre, 1 is poor, 0 is a violation.`;

function buildJudgePrompt(draft: { subject: string; body: string }, evidence: EvidenceObject[], audience: string): string {
  const evidenceBlock = evidence.map((e) => `- [${e.id}] ${e.text}`).join("\n");
  return `Score this cold-email draft on 10 dimensions, 0-4 each.

EVIDENCE THE AUTHOR WAS GIVEN (any claim beyond this is unsupported):
${evidenceBlock}

DRAFT SUBJECT: ${draft.subject}
DRAFT BODY (greeting and compliance footer are added separately — do not penalize their absence):
${draft.body}

Dimensions:
1. message_job — does the message have exactly one clear job (test a relevance hypothesis)?
2. observation — one specific, evidence-grounded observation about the prospect (0 if invented)?
3. tentative_hypothesis — is the hypothesis visibly tentative, inviting correction?
4. question_quality — is the single question open, specific, and genuinely worth answering?
5. value_restraint — at most one compact proof point; no feature dump, no pitch deck?
6. natural_voice — warm, direct, unhurried; would a busy person read it as written by a person?
7. autonomy — can the recipient comfortably say no, correct the sender, or ignore it; zero pressure or manufactured urgency?
8. claim_accuracy — every claim traceable to the evidence above or plainly generic (0 if any fabrication)?
9. channel_fit — appropriate for a first-touch email to ${audience}?
10. length_load — short, low cognitive load, nothing that needs re-reading?

Respond with ONLY a JSON object of integer scores, e.g.:
{"message_job": 3, "observation": 4, "tentative_hypothesis": 3, "question_quality": 3, "value_restraint": 3, "natural_voice": 3, "autonomy": 4, "claim_accuracy": 3, "channel_fit": 3, "length_load": 4}`;
}

export async function judgeReachDraft(
  tenant: { id: string; settings: TenantSettings },
  draft: { subject: string; body: string; evidence: EvidenceObject[] },
  /** The pack's buyer persona (config.reachBrief.judgeAudience). The default
   * stays the live esports wording so packs without one judge identically. */
  audience = "a school administrator",
): Promise<JudgeResult> {
  const generated = await generateForTenant(tenant, {
    system: JUDGE_SYSTEM,
    prompt: buildJudgePrompt(draft, draft.evidence, audience),
    // Room for reasoning-model thinking before the score object.
    maxTokens: 4096,
    temperature: 0,
  });
  if (!generated.ok) {
    return { ok: false, detail: `${generated.reason}${generated.detail ? `: ${generated.detail}` : ""}` };
  }

  const parsed = scoreSchema.safeParse(extractJson(generated.text));
  if (!parsed.success) return { ok: false, detail: "judge returned unparseable scores" };

  return { ok: true, result: evaluateScores(parsed.data as Record<JudgeDimension, number>) };
}
