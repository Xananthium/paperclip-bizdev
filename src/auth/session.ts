/**
 * Session auth: opaque token in an httpOnly cookie, sha256(token) stored in
 * the sessions table. Tenant selection via a second cookie (validated
 * against memberships on every request — never trusted blindly).
 */
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db/client";
import { sessions, users, memberships, tenants } from "@/db/schema";

const SESSION_COOKIE = "pc_session";
const TENANT_COOKIE = "pc_tenant";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createSession(userId: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.insert(sessions).values({ userId, tokenHash: hashToken(token), expiresAt });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
  }
  jar.delete(SESSION_COOKIE);
  jar.delete(TENANT_COOKIE);
}

export interface AuthContext {
  user: { id: string; email: string; name: string | null };
  tenant: typeof tenants.$inferSelect;
  role: "owner" | "member";
}

/** Resolve the current session → user → active tenant. Null if unauthenticated. */
export async function getAuth(): Promise<AuthContext | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      name: users.name,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(
      and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, new Date())),
    );
  const row = rows[0];
  if (!row) return null;

  const memberRows = await db
    .select({ tenant: tenants, role: memberships.role })
    .from(memberships)
    .innerJoin(tenants, eq(memberships.tenantId, tenants.id))
    .where(eq(memberships.userId, row.userId));
  if (memberRows.length === 0) return null;

  const wantedTenantId = jar.get(TENANT_COOKIE)?.value;
  const active =
    memberRows.find((m) => m.tenant.id === wantedTenantId) ?? memberRows[0];

  return {
    user: { id: row.userId, email: row.email, name: row.name },
    tenant: active.tenant,
    role: active.role,
  };
}

/** Like getAuth but throws a Response-shaped error for API routes. */
export async function requireAuth(): Promise<AuthContext> {
  const auth = await getAuth();
  if (!auth) {
    throw new Response(JSON.stringify({ error: "unauthenticated" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  return auth;
}
