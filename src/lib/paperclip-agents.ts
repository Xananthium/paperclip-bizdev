/** Bridge to the (customer's) Paperclip agent control plane. The agent
 * board stays invisible to end users — this files tickets INTO it. */
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { integrations, type PaperclipIntegrationConfig } from "@/db/schema";
import { decryptCredentials } from "@/lib/crypto";

export async function getPaperclipConfig(
  tenantId: string,
): Promise<PaperclipIntegrationConfig | null> {
  const [row] = await db
    .select()
    .from(integrations)
    .where(
      and(eq(integrations.tenantId, tenantId), eq(integrations.kind, "paperclip_agents")),
    );
  if (!row || row.status !== "active") return null;
  return decryptCredentials<PaperclipIntegrationConfig>(row.configEncrypted);
}

async function resolveCompanyId(config: PaperclipIntegrationConfig): Promise<string | null> {
  if (config.companyId) return config.companyId;
  try {
    const headers: Record<string, string> = {};
    if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
    const res = await fetch(`${config.baseUrl.replace(/\/$/, "")}/api/companies`, {
      headers,
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const companies = (await res.json()) as { id: string }[];
    return companies[0]?.id ?? null;
  } catch {
    return null;
  }
}

export async function fileAgentTicket(
  tenantId: string,
  input: { title: string; description: string; priority?: "high" | "medium" | "low" },
): Promise<{ ok: boolean; identifier?: string; error?: string }> {
  const config = await getPaperclipConfig(tenantId);
  if (!config) return { ok: false, error: "paperclip_agents integration not configured" };
  const companyId = await resolveCompanyId(config);
  if (!companyId) return { ok: false, error: "could not resolve company" };

  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
    const res = await fetch(
      `${config.baseUrl.replace(/\/$/, "")}/api/companies/${companyId}/issues`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          title: input.title,
          description: input.description,
          priority: input.priority ?? "medium",
          status: "todo",
          ...(config.defaultAgentId ? { assigneeAgentId: config.defaultAgentId } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const issue = (await res.json()) as { identifier?: string };
    return { ok: true, identifier: issue.identifier };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
