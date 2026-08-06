import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { integrations, tenants, type AiIntegrationConfig } from "@/db/schema";
import { withOwner } from "@/auth/api";
import { encryptCredentials } from "@/lib/crypto";
import { assertSafeOutboundUrl } from "@/lib/outbound-url";

const saveSchema = z.object({
  provider: z.enum(["openai", "anthropic", "openrouter", "custom"]),
  apiKey: z.string().min(8).max(500),
  baseUrl: z.string().url().max(300).optional().or(z.literal("")),
  model: z.string().max(120).optional(),
  /** Whole dollars. Stored and displayed; see the enforcement note below. */
  spendCapUsd: z.number().int().min(1).max(100_000).optional(),
});

const DEFAULT_BASE: Record<string, string> = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
};

/** Liveness probe.
 *
 * Both providers expose a model-listing endpoint that authenticates the key
 * without generating a single token — so verifying a key costs the customer
 * nothing. A probe that ran a completion would put a charge on their bill
 * just for visiting a settings page. */
async function probe(
  config: AiIntegrationConfig,
): Promise<{ ok: boolean; error?: string; detail?: string }> {
  const base = (config.baseUrl || DEFAULT_BASE[config.provider] || "").replace(/\/$/, "");
  if (!base) return { ok: false, error: "a base URL is required for a custom provider" };

  const headers: Record<string, string> =
    config.provider === "anthropic"
      ? { "x-api-key": config.apiKey, "anthropic-version": "2023-06-01" }
      : { Authorization: `Bearer ${config.apiKey}` };

  // OpenRouter's /models is unauthenticated, so it can't verify a key; /key
  // returns the key's own metadata and authenticates it for free.
  const probePath = config.provider === "openrouter" ? "/key" : "/models";
  try {
    const res = await fetch(`${base}${probePath}`, {
      headers,
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: "the provider rejected that key (401/403)" };
    }
    if (!res.ok) return { ok: false, error: `HTTP ${res.status} from ${base}${probePath}` };

    const body = (await res.json().catch(() => null)) as { data?: unknown[] } | null;
    const count = Array.isArray(body?.data) ? body.data.length : null;
    return {
      ok: true,
      detail: count === null ? "Key accepted" : `Key accepted — ${count} models available`,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Save + verify a BYO AI key.
 *
 * SPEND CAP HONESTY: `spendCapUsd` is persisted to tenants.settings and
 * shown back to the customer, and that is ALL it does today. It is not
 * enforced, because there is nothing to enforce it against — no code path
 * calls this key yet (AIAdapter.generateText is declared and unimplemented,
 * see src/adapters/ai/types.ts), so no spend can occur and no meter exists
 * to check a cap against. Wiring the adapter is a separate task, and the
 * cap must be enforced at that call site — before the request, against a
 * persisted per-period usage total — at the same time. The UI says this in
 * plain words rather than implying a guarantee that does not exist. */
export const POST = withOwner(async (req, auth) => {
  if (auth.role !== "owner") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const parsed = saveSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const { provider, apiKey, baseUrl, model, spendCapUsd } = parsed.data;

  if (baseUrl) {
    try {
      await assertSafeOutboundUrl(baseUrl);
    } catch {
      return NextResponse.json({ error: "unsafe_base_url" }, { status: 400 });
    }
  }

  const config: AiIntegrationConfig = {
    provider,
    apiKey,
    baseUrl: baseUrl || undefined,
    model: model || undefined,
  };

  const test = await probe(config);
  const values = {
    tenantId: auth.tenant.id,
    kind: "ai_provider" as const,
    configEncrypted: encryptCredentials(config),
    status: test.ok ? ("active" as const) : ("error" as const),
    lastError: test.error ?? null,
  };

  const [existing] = await db
    .select({ id: integrations.id })
    .from(integrations)
    .where(and(eq(integrations.tenantId, auth.tenant.id), eq(integrations.kind, "ai_provider")));
  if (existing) {
    await db.update(integrations).set(values).where(eq(integrations.id, existing.id));
  } else {
    await db.insert(integrations).values(values);
  }

  // Non-secret half lives in tenants.settings so rendering the page never
  // has to decrypt anything.
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, auth.tenant.id));
  await db
    .update(tenants)
    .set({
      settings: {
        ...tenant.settings,
        aiProvider: provider,
        ...(model ? { aiModel: model } : {}),
        ...(baseUrl ? { aiBaseUrl: baseUrl } : {}),
        ...(spendCapUsd !== undefined ? { aiSpendCapUsd: spendCapUsd } : {}),
      },
    })
    .where(eq(tenants.id, auth.tenant.id));

  return NextResponse.json({ ok: test.ok, detail: test.detail, error: test.error });
});

/** Remove the key. The product is fully functional without one, so this is
 * a first-class action, not a hidden one. */
export const DELETE = withOwner(async (_req, auth) => {
  if (auth.role !== "owner") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  await db
    .delete(integrations)
    .where(and(eq(integrations.tenantId, auth.tenant.id), eq(integrations.kind, "ai_provider")));

  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, auth.tenant.id));
  const { aiProvider: _p, aiModel: _m, aiBaseUrl: _b, ...rest } = tenant.settings;
  await db.update(tenants).set({ settings: rest }).where(eq(tenants.id, auth.tenant.id));

  return NextResponse.json({ ok: true });
});
