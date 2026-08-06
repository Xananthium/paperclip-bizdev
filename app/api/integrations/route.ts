import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { integrations, type PaperclipIntegrationConfig } from "@/db/schema";
import { withAuth, withOwner } from "@/auth/api";
import { encryptCredentials } from "@/lib/crypto";

export const GET = withAuth(async (_req, auth) => {
  const rows = await db
    .select({
      id: integrations.id,
      kind: integrations.kind,
      status: integrations.status,
      lastError: integrations.lastError,
      createdAt: integrations.createdAt,
    })
    .from(integrations)
    .where(eq(integrations.tenantId, auth.tenant.id));
  return NextResponse.json({ integrations: rows });
});

const saveSchema = z.object({
  kind: z.literal("paperclip_agents"),
  baseUrl: z.string().url().max(300),
  apiKey: z.string().max(2000),
  companyId: z.string().max(100).optional(),
  defaultAgentId: z.string().max(100).optional(),
});

async function testPaperclip(config: PaperclipIntegrationConfig): Promise<{ ok: boolean; error?: string; detail?: string }> {
  try {
    const headers: Record<string, string> = {};
    if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
    const res = await fetch(`${config.baseUrl.replace(/\/$/, "")}/api/companies`, {
      headers,
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const companies = (await res.json()) as { id: string; name: string }[];
    const names = Array.isArray(companies) ? companies.map((c) => c.name).join(", ") : "";
    return { ok: true, detail: names ? `Connected — orgs: ${names}` : "Connected" };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Save (upsert) + verify the Paperclip Agents connection. */
export const POST = withOwner(async (req, auth) => {
  if (auth.role !== "owner") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const parsed = saveSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const config: PaperclipIntegrationConfig = {
    baseUrl: parsed.data.baseUrl,
    apiKey: parsed.data.apiKey,
    companyId: parsed.data.companyId,
    defaultAgentId: parsed.data.defaultAgentId,
  };

  const test = await testPaperclip(config);
  const values = {
    tenantId: auth.tenant.id,
    kind: "paperclip_agents" as const,
    configEncrypted: encryptCredentials(config),
    status: test.ok ? ("active" as const) : ("error" as const),
    lastError: test.error ?? null,
  };

  const [existing] = await db
    .select({ id: integrations.id })
    .from(integrations)
    .where(
      and(
        eq(integrations.tenantId, auth.tenant.id),
        eq(integrations.kind, "paperclip_agents"),
      ),
    );
  if (existing) {
    await db.update(integrations).set(values).where(eq(integrations.id, existing.id));
  } else {
    await db.insert(integrations).values(values);
  }

  return NextResponse.json({ ok: test.ok, detail: test.detail, error: test.error });
});
