/** Tenant-scoped text generation: loads the BYO `ai_provider` integration,
 * enforces the daily request budget BEFORE any provider call, and meters
 * every call into `ai_usage`. All REACH drafting goes through here — nothing
 * else in the codebase may call a text model directly, so the budget and the
 * meter cannot be bypassed by a new call site. */
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { aiUsage, integrations, type AiIntegrationConfig, type TenantSettings } from "@/db/schema";
import { decryptCredentials } from "@/lib/crypto";
import { createTextAdapter } from "./openai-compat";
import type { GenerateResult } from "./types";

/** Well under every free tier we'd point at (Groq ~30 req/min, Gemini
 * 1,500/day) yet ~3x the pilot's worst day (30 drafts x 2 calls). */
const DEFAULT_DAILY_REQUEST_BUDGET = 200;

function utcDay(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function loadTenantAiConfig(tenantId: string): Promise<AiIntegrationConfig | null> {
  const [row] = await db
    .select()
    .from(integrations)
    .where(and(eq(integrations.tenantId, tenantId), eq(integrations.kind, "ai_provider")));
  if (!row || row.status !== "active") return null;
  try {
    return decryptCredentials<AiIntegrationConfig>(row.configEncrypted);
  } catch {
    return null;
  }
}

export async function aiRequestsUsedToday(tenantId: string): Promise<number> {
  const [row] = await db
    .select({ requests: aiUsage.requests })
    .from(aiUsage)
    .where(and(eq(aiUsage.tenantId, tenantId), eq(aiUsage.day, utcDay())));
  return row?.requests ?? 0;
}

async function meter(tenantId: string, usage?: { inputTokens: number; outputTokens: number }) {
  const inTok = usage?.inputTokens ?? 0;
  const outTok = usage?.outputTokens ?? 0;
  await db
    .insert(aiUsage)
    .values({ tenantId, day: utcDay(), requests: 1, inputTokens: inTok, outputTokens: outTok })
    .onConflictDoUpdate({
      target: [aiUsage.tenantId, aiUsage.day],
      set: {
        requests: sql`${aiUsage.requests} + 1`,
        inputTokens: sql`${aiUsage.inputTokens} + ${inTok}`,
        outputTokens: sql`${aiUsage.outputTokens} + ${outTok}`,
        updatedAt: sql`now()`,
      },
    });
}

/** One budgeted, metered text-generation call for a tenant.
 *
 * Failed provider calls still count a request — a misbehaving provider
 * burning the budget is the desired outcome (the pipeline falls back to
 * templates), not an accounting gap that lets it be hammered all day. */
export async function generateForTenant(
  tenant: { id: string; settings: TenantSettings },
  input: { system?: string; prompt: string; maxTokens?: number; temperature?: number },
): Promise<GenerateResult> {
  const config = await loadTenantAiConfig(tenant.id);
  if (!config) return { ok: false, reason: "not_configured", detail: "no active ai_provider integration" };

  const budget = tenant.settings.aiDailyRequestBudget ?? DEFAULT_DAILY_REQUEST_BUDGET;
  const used = await aiRequestsUsedToday(tenant.id);
  if (used >= budget) {
    return { ok: false, reason: "budget_exhausted", detail: `${used}/${budget} requests today` };
  }

  const adapter = createTextAdapter(config);
  const result = await adapter.generateText!(input);
  await meter(tenant.id, result.ok ? result.usage : undefined);
  return result;
}
