import "../../src/env";
/** Headless equivalent of Settings → AI: upsert a tenant's ai_provider
 * integration + the non-secret settings half. Same storage shape as
 * app/api/settings/ai/route.ts (config AES-GCM encrypted, provider/model/
 * baseUrl mirrored into tenants.settings), no probe.
 *
 * Usage:
 *   pnpm tsx scripts/dev/set-ai-provider.ts <tenant-slug> <provider> <apiKey> [baseUrl] [model]
 * e.g. Groq:   … crm-demo custom gsk_… https://api.groq.com/openai/v1 llama-3.3-70b-versatile
 * e.g. Ollama: … crm-demo custom ollama-local http://localhost:11434/v1 glm-4.7-flash
 */
import { and, eq } from "drizzle-orm";
import { db, sql } from "../../src/db/client";
import { integrations, tenants, type AiIntegrationConfig } from "../../src/db/schema";
import { encryptCredentials } from "../../src/lib/crypto";

async function main() {
  const [slug, provider, apiKey, baseUrl, model] = process.argv.slice(2);
  if (!slug || !provider || !apiKey) {
    console.error("usage: set-ai-provider.ts <tenant-slug> <openai|anthropic|custom> <apiKey> [baseUrl] [model]");
    process.exit(1);
  }
  if (!["openai", "anthropic", "custom"].includes(provider)) throw new Error(`bad provider ${provider}`);

  const [tenant] = await db.select().from(tenants).where(eq(tenants.slug, slug));
  if (!tenant) throw new Error(`tenant ${slug} not found`);

  const config: AiIntegrationConfig = {
    provider: provider as AiIntegrationConfig["provider"],
    apiKey,
    baseUrl: baseUrl || undefined,
    model: model || undefined,
  };

  const values = {
    tenantId: tenant.id,
    kind: "ai_provider" as const,
    configEncrypted: encryptCredentials(config),
    status: "active" as const,
    lastError: null,
  };
  const [existing] = await db
    .select({ id: integrations.id })
    .from(integrations)
    .where(and(eq(integrations.tenantId, tenant.id), eq(integrations.kind, "ai_provider")));
  if (existing) {
    await db.update(integrations).set(values).where(eq(integrations.id, existing.id));
  } else {
    await db.insert(integrations).values(values);
  }

  await db
    .update(tenants)
    .set({
      settings: {
        ...tenant.settings,
        aiProvider: config.provider,
        ...(model ? { aiModel: model } : {}),
        ...(baseUrl ? { aiBaseUrl: baseUrl } : {}),
      },
    })
    .where(eq(tenants.id, tenant.id));

  console.log(`ai_provider set for ${slug}: ${provider} ${model ?? ""} ${baseUrl ?? ""}`);
  await sql.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
