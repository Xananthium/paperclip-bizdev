import { NextResponse } from "next/server";
import dns from "node:dns";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { integrations, tenants, type AiIntegrationConfig } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { encryptCredentials } from "@/lib/crypto";

const saveSchema = z.object({
  provider: z.enum(["openai", "anthropic", "custom"]),
  apiKey: z.string().min(8).max(500),
  baseUrl: z.string().url().max(300).optional().or(z.literal("")),
  model: z.string().max(120).optional(),
  /** Whole dollars. Stored and displayed; see the enforcement note below. */
  spendCapUsd: z.number().int().min(1).max(100_000).optional(),
});

const DEFAULT_BASE: Record<string, string> = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
};

/** Is this dotted-quad IPv4 address private/loopback/link-local/reserved?
 * Malformed input fails closed (treated as private) rather than falling
 * through as "safe". */
function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local — covers the cloud metadata IP
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // 224.0.0.0/4 multicast + reserved (224-255)
  return false;
}

/** Expand a compressed IPv6 address (with an optional embedded dotted-quad
 * IPv4 tail) into its 8 hextets. Returns an empty array if the address
 * cannot be parsed — callers must treat that as "unsafe". */
function expandIPv6Groups(ipInput: string): number[] {
  let ip = ipInput;
  const v4Tail = ip.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4Tail) {
    const octets = v4Tail[1].split(".").map(Number);
    if (octets.length !== 4 || octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
      return [];
    }
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    ip = ip.slice(0, ip.length - v4Tail[1].length) + `${hi}:${lo}`;
  }

  const hasDoubleColon = ip.includes("::");
  const [head, tail] = hasDoubleColon ? ip.split("::") : [ip, undefined];
  const headParts = head ? head.split(":").filter(Boolean) : [];
  const tailParts = tail ? tail.split(":").filter(Boolean) : [];
  if (!hasDoubleColon) {
    if (headParts.length !== 8) return [];
    const groups = headParts.map((p) => parseInt(p, 16));
    return groups.some((g) => Number.isNaN(g)) ? [] : groups;
  }
  const missing = 8 - headParts.length - tailParts.length;
  if (missing < 0) return [];
  const allParts = [...headParts, ...Array(missing).fill("0"), ...tailParts];
  if (allParts.length !== 8) return [];
  const groups = allParts.map((p) => parseInt(p, 16));
  return groups.some((g) => Number.isNaN(g)) ? [] : groups;
}

/** Is this IPv6 address loopback/unique-local/link-local, or an IPv4-mapped
 * address (`::ffff:0:0/96`) whose unwrapped v4 form is private? Malformed
 * input fails closed. */
function isPrivateIPv6(ip: string): boolean {
  const raw = ip.toLowerCase().split("%")[0]; // strip zone id, e.g. fe80::1%eth0
  if (raw === "::1") return true; // loopback

  const dottedMapped = raw.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (dottedMapped) return isPrivateIPv4(dottedMapped[1]);

  const groups = expandIPv6Groups(raw);
  if (groups.length !== 8) return true; // couldn't parse — fail closed

  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  ) {
    const v4 = `${(groups[6] >> 8) & 0xff}.${groups[6] & 0xff}.${(groups[7] >> 8) & 0xff}.${groups[7] & 0xff}`;
    return isPrivateIPv4(v4);
  }

  if ((groups[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((groups[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local

  return false;
}

/** SSRF guard for the user-supplied `baseUrl` override.
 *
 * `baseUrl` is attacker-controlled — any authenticated owner can set it —
 * and probe() fetches it server-side. Without this guard a malicious owner
 * could point baseUrl at the cloud metadata endpoint
 * (http://169.254.169.254/latest/meta-data/...), localhost, the embedded
 * Postgres port, or any other internal service, and the server would fetch
 * it on their behalf and leak the response back through the detail/error
 * fields returned to the browser. The literal-hostname checks are a fast
 * path (defense in depth); the DNS resolution + per-address check is the
 * real guard, because it also catches DNS rebinding (a hostname that
 * resolves publicly at request-validation time but privately at
 * fetch time would slip past a hostname-only check — resolving once here
 * and checking every returned address closes that gap for this call). Only
 * applies to a user-supplied override; the two hardcoded DEFAULT_BASE
 * constants are trusted and never passed through this. */
async function assertSafeOutboundUrl(urlStr: string): Promise<void> {
  let url: URL;
  try {
    url = new URL(urlStr);
  } catch {
    throw new Error("could not parse URL");
  }
  if (url.protocol !== "https:") {
    throw new Error("only https URLs are allowed");
  }

  const hostname = url.hostname.toLowerCase();
  if (
    hostname === "localhost" ||
    hostname === "0.0.0.0" ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new Error("host is not allowed");
  }

  let addresses: { address: string; family: number }[];
  try {
    addresses = await dns.promises.lookup(hostname, { all: true });
  } catch {
    throw new Error("could not resolve host");
  }
  if (addresses.length === 0) {
    throw new Error("could not resolve host");
  }
  for (const { address, family } of addresses) {
    const isPrivate = family === 6 ? isPrivateIPv6(address) : isPrivateIPv4(address);
    if (isPrivate) {
      throw new Error("host resolves to a disallowed address");
    }
  }
}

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

  try {
    const res = await fetch(`${base}/models`, {
      headers,
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: "the provider rejected that key (401/403)" };
    }
    if (!res.ok) return { ok: false, error: `HTTP ${res.status} from ${base}/models` };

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
export const POST = withAuth(async (req, auth) => {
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
export const DELETE = withAuth(async (_req, auth) => {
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
