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
import { demoAutoLoginEmail } from "@/env";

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

type CookieJar = Awaited<ReturnType<typeof cookies>>;
type ResolvedUser = { id: string; email: string; name: string | null };

/** Shared by the real session path and the demo auto-login path below:
 * given an already-identified user, look up their memberships and pick the
 * active tenant. Behavior — including the pc_tenant cookie validation
 * against real memberships — is identical for both callers; only how the
 * user was identified differs. Null if the user has no membership
 * anywhere, same as the pre-refactor inline logic. */
async function resolveMembership(
  user: ResolvedUser,
  jar: CookieJar,
): Promise<AuthContext | null> {
  const memberRows = await db
    .select({ tenant: tenants, role: memberships.role })
    .from(memberships)
    .innerJoin(tenants, eq(memberships.tenantId, tenants.id))
    .where(eq(memberships.userId, user.id));
  if (memberRows.length === 0) return null;

  const wantedTenantId = jar.get(TENANT_COOKIE)?.value;
  const active =
    memberRows.find((m) => m.tenant.id === wantedTenantId) ?? memberRows[0];

  return {
    user: { id: user.id, email: user.email, name: user.name },
    tenant: active.tenant,
    role: active.role,
  };
}

/** Resolve the current session → user → active tenant. Null if unauthenticated. */
export async function getAuth(): Promise<AuthContext | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;

  if (token) {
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
    if (row) {
      return resolveMembership({ id: row.userId, email: row.email, name: row.name }, jar);
    }
    // Cookie present but no matching unexpired session row (bad/expired
    // token) falls through to the demo check below exactly like "no
    // cookie at all" — it is NOT treated as a valid session.
  }

  // -------------------------------------------------------------------
  // DEMO AUTO-LOGIN — for temporary, unattended demo exposure only (e.g.
  // a few-hour Cloudflare tunnel to let a prospect click around with no
  // login step and no credentials to hand out).
  //
  // Only reached when no valid session cookie resolved above. Gated by
  // DEMO_AUTO_LOGIN_EMAIL (src/env.ts, fail-closed: unset/empty = this
  // block never runs and getAuth behaves exactly as it always has).
  //
  // When on, this grants UNAUTHENTICATED access to the tenant(s) of the
  // configured user — no password check. It must be OFF (unset) in any
  // real deployment. If the configured email doesn't exist, or exists but
  // has no membership, this returns null — it never falls back to "first
  // user in the table" or any other guess, so a typo'd or stale env var
  // can never silently grant access to an arbitrary tenant.
  //
  // Tenant scoping and role resolution below are the exact same
  // resolveMembership() call — and the same pc_tenant cookie validation
  // against real memberships — used by the normal session path above.
  // -------------------------------------------------------------------
  const demoEmail = demoAutoLoginEmail();
  if (!demoEmail) return null;

  const demoRows = await db
    .select({ id: users.id, email: users.email, name: users.name })
    .from(users)
    .where(eq(users.email, demoEmail));
  const demoUser = demoRows[0];
  if (!demoUser) return null;

  return resolveMembership(demoUser, jar);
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
