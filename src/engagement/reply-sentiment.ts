/** Reply sentiment: the difference between "yes, let's talk" and "remove
 * me" — which previously scored identically (+3) and did nothing else.
 *
 * Classification is two-layer:
 *   1. LLM via the tenant's own AI provider (budget + meter enforced by
 *      generateForTenant) when one is configured;
 *   2. deterministic keyword rules as both the no-provider path and the
 *      fallback for any provider failure — a reply must always end up
 *      classified, never wedged behind an API error.
 *
 * Downstream: positive → explicit_positive_reply (12) in the engagement
 * component; neutral → human_neutral_reply (3); negative → 0; opt_out → 0
 * AND a suppression row (the polite reading of "stop emailing me").
 */
import type { TenantSettings } from "@/db/schema";
import { generateForTenant } from "@/adapters/ai/tenant";

export type ReplySentiment = "positive" | "neutral" | "negative" | "opt_out";

const OPT_OUT_PATTERNS =
  /unsubscribe|remove me|take me off|stop (emailing|contacting|sending)|do not (email|contact)|opt me out|no longer wish/i;
const NEGATIVE_PATTERNS =
  /not interested|no interest|not a fit|no thanks|no thank you|please don'?t|not for us|we('| a)re (all )?set|pass on this/i;
const POSITIVE_PATTERNS =
  /interested|let'?s talk|happy to (chat|talk|meet)|call me|schedule|set up a (call|meeting|demo)|tell me more|send (me )?(more|the|a)|sounds (good|great|interesting)|would love|book a|pricing|quote|yes[,.!\s]/i;

/** Order matters: an opt-out phrase wins even when politely wrapped in
 * "thanks, but" positivity, and explicit negatives beat keyword-positive
 * fragments ("not interested in scheduling anything"). */
export function classifySentimentDeterministic(snippet: string): ReplySentiment {
  const text = snippet.slice(0, 2000);
  if (OPT_OUT_PATTERNS.test(text)) return "opt_out";
  if (NEGATIVE_PATTERNS.test(text)) return "negative";
  if (POSITIVE_PATTERNS.test(text)) return "positive";
  return "neutral";
}

const VALID: ReadonlySet<string> = new Set(["positive", "neutral", "negative", "opt_out"]);

export async function classifyReplySentiment(
  tenant: { id: string; settings: TenantSettings },
  snippet: string,
): Promise<ReplySentiment> {
  const deterministic = classifySentimentDeterministic(snippet);
  try {
    const generated = await generateForTenant(tenant, {
      system:
        "You classify sales email replies. Answer with EXACTLY one word from: positive, neutral, negative, opt_out. " +
        "positive = wants to engage (meeting, info, pricing, interest). " +
        "negative = declines but does not ask to stop being contacted. " +
        "opt_out = asks to be removed / stop emailing / unsubscribe. " +
        "neutral = anything else (out-of-office, forwarding, ambiguous).",
      prompt: `Reply text:\n"""\n${snippet.slice(0, 1500)}\n"""\n\nOne word:`,
      maxTokens: 8,
      temperature: 0,
    });
    if (!generated.ok) return deterministic;
    const word = generated.text.trim().toLowerCase().replace(/[^a-z_]/g, "");
    // Deterministic opt-out detection overrides a softer model read — a
    // missed opt-out is a compliance failure, a missed "positive" is not.
    if (deterministic === "opt_out") return "opt_out";
    return VALID.has(word) ? (word as ReplySentiment) : deterministic;
  } catch {
    return deterministic;
  }
}
