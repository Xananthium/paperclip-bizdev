/** getAuth()'s demo auto-login fallback (src/auth/session.ts +
 * DEMO_AUTO_LOGIN_EMAIL in src/env.ts).
 *
 * The app is occasionally exposed over a temporary Cloudflare tunnel for a
 * prospect demo, and the owner doesn't want to hand out credentials. Auth
 * itself can't be removed — getAuth() is the tenant-isolation control every
 * page and API route relies on — so instead there's a strictly env-gated
 * fallback: when no valid session cookie resolves, and only then, getAuth()
 * may resolve to a specific pre-configured user's existing membership.
 *
 * What must hold, every time:
 *  1. Off (env unset) → zero behavior change, not even an extra query.
 *  2. A real valid session cookie ALWAYS wins over the demo fallback.
 *  3. A misconfigured demo email (doesn't exist, or exists with no
 *     membership) must return null — never fall back to "first user in
 *     the table" or any other guess.
 *  4. Tenant scoping (the pc_tenant cookie validated against real
 *     memberships) and role resolution work identically for the demo path
 *     as for the real session path — same resolveMembership() call.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dbQueue = vi.hoisted(() => ({ queue: [] as unknown[][] }));
const cookieState = vi.hoisted(() => ({ entries: {} as Record<string, string> }));

function nextResult(): unknown[] {
  if (dbQueue.queue.length === 0) {
    throw new Error(
      "test db stub: no queued result for this select — an unexpected query ran",
    );
  }
  return dbQueue.queue.shift()!;
}

// Mirrors session.ts's exact call shapes:
//   db.select(cols).from(t).innerJoin(t2, cond).where(cond)   (sessions+users, memberships+tenants)
//   db.select(cols).from(t).where(cond)                        (users by email, demo lookup)
vi.mock("@/db/client", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: async () => nextResult(),
        innerJoin: () => ({
          where: async () => nextResult(),
        }),
      }),
    }),
  },
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name in cookieState.entries ? { name, value: cookieState.entries[name] } : undefined,
  }),
}));

import { getAuth } from "@/auth/session";

const TENANT_1 = {
  id: "tenant-1",
  slug: "acme",
  name: "Acme",
  branding: {},
  settings: {},
  createdAt: new Date(),
};

const TENANT_2 = {
  id: "tenant-2",
  slug: "beta",
  name: "Beta Co",
  branding: {},
  settings: {},
  createdAt: new Date(),
};

const REAL_USER = { id: "user-real", email: "real@example.com", name: "Real User" };
const DEMO_USER = { id: "user-demo", email: "demo@example.com", name: "Demo User" };

beforeEach(() => {
  dbQueue.queue = [];
  cookieState.entries = {};
  delete process.env.DEMO_AUTO_LOGIN_EMAIL;
});

afterEach(() => {
  delete process.env.DEMO_AUTO_LOGIN_EMAIL;
});

describe("demo auto-login OFF (env unset)", () => {
  it("behaves exactly as before: no session cookie → null, no query attempted at all", async () => {
    // Queue stays empty. If getAuth touched the db in any way (real path
    // or a demo fallback that shouldn't exist), nextResult() throws and
    // this test fails loudly instead of silently passing.
    await expect(getAuth()).resolves.toBeNull();
    expect(dbQueue.queue).toHaveLength(0);
  });

  it("real session cookie still resolves normally with demo var unset", async () => {
    cookieState.entries = { pc_session: "real-token" };
    dbQueue.queue = [
      [{ userId: REAL_USER.id, email: REAL_USER.email, name: REAL_USER.name }],
      [{ tenant: TENANT_1, role: "owner" }],
    ];

    const auth = await getAuth();
    expect(auth).toEqual({
      user: REAL_USER,
      tenant: TENANT_1,
      role: "owner",
    });
    expect(dbQueue.queue).toHaveLength(0);
  });
});

describe("demo auto-login ON", () => {
  it("no session cookie → resolves to the configured demo user with correct tenant and role", async () => {
    process.env.DEMO_AUTO_LOGIN_EMAIL = DEMO_USER.email;
    dbQueue.queue = [
      [{ id: DEMO_USER.id, email: DEMO_USER.email, name: DEMO_USER.name }],
      [{ tenant: TENANT_1, role: "member" }],
    ];

    const auth = await getAuth();
    expect(auth).toEqual({
      user: DEMO_USER,
      tenant: TENANT_1,
      role: "member",
    });
    expect(dbQueue.queue).toHaveLength(0);
  });

  it("configured email does not exist → returns null, does NOT fall back to any other user", async () => {
    process.env.DEMO_AUTO_LOGIN_EMAIL = "nobody-configured@example.com";
    // Only the user-by-email lookup is queued, empty. If the code fell
    // back to guessing a user (e.g. "first row"), it would need a second
    // queued result and nextResult() would throw instead — proving no
    // such fallback exists.
    dbQueue.queue = [[]];

    await expect(getAuth()).resolves.toBeNull();
    expect(dbQueue.queue).toHaveLength(0);
  });

  it("configured email exists but has no membership anywhere → returns null, grants nothing", async () => {
    process.env.DEMO_AUTO_LOGIN_EMAIL = DEMO_USER.email;
    dbQueue.queue = [
      [{ id: DEMO_USER.id, email: DEMO_USER.email, name: DEMO_USER.name }],
      [], // memberships join returns no rows
    ];

    await expect(getAuth()).resolves.toBeNull();
    expect(dbQueue.queue).toHaveLength(0);
  });

  it("a REAL valid session cookie present → the real session wins, demo fallback is never consulted", async () => {
    process.env.DEMO_AUTO_LOGIN_EMAIL = DEMO_USER.email;
    cookieState.entries = { pc_session: "real-token" };
    // Exactly the two queries the real path makes. If getAuth also
    // consulted the demo path (a third, users-by-email query), the queue
    // would run dry and nextResult() would throw.
    dbQueue.queue = [
      [{ userId: REAL_USER.id, email: REAL_USER.email, name: REAL_USER.name }],
      [{ tenant: TENANT_1, role: "owner" }],
    ];

    const auth = await getAuth();
    expect(auth?.user.email).toBe(REAL_USER.email);
    expect(auth?.role).toBe("owner");
    expect(dbQueue.queue).toHaveLength(0);
  });

  it("an invalid/expired session cookie is NOT treated as valid — falls through to demo resolution", async () => {
    process.env.DEMO_AUTO_LOGIN_EMAIL = DEMO_USER.email;
    cookieState.entries = { pc_session: "stale-or-forged-token" };
    dbQueue.queue = [
      [], // sessions+users join: no matching unexpired session row
      [{ id: DEMO_USER.id, email: DEMO_USER.email, name: DEMO_USER.name }],
      [{ tenant: TENANT_1, role: "member" }],
    ];

    const auth = await getAuth();
    expect(auth?.user.email).toBe(DEMO_USER.email);
    expect(dbQueue.queue).toHaveLength(0);
  });

  it("honors the pc_tenant cookie against real memberships and reports the matching role — member stays member", async () => {
    process.env.DEMO_AUTO_LOGIN_EMAIL = DEMO_USER.email;
    cookieState.entries = { pc_tenant: TENANT_2.id };
    dbQueue.queue = [
      [{ id: DEMO_USER.id, email: DEMO_USER.email, name: DEMO_USER.name }],
      [
        { tenant: TENANT_1, role: "owner" },
        { tenant: TENANT_2, role: "member" },
      ],
    ];

    const auth = await getAuth();
    expect(auth?.tenant.id).toBe(TENANT_2.id);
    expect(auth?.role).toBe("member");
  });

  it("an unrecognized pc_tenant cookie value does not grant an unlisted tenant — falls back to the first real membership", async () => {
    process.env.DEMO_AUTO_LOGIN_EMAIL = DEMO_USER.email;
    cookieState.entries = { pc_tenant: "tenant-not-a-member-of" };
    dbQueue.queue = [
      [{ id: DEMO_USER.id, email: DEMO_USER.email, name: DEMO_USER.name }],
      [{ tenant: TENANT_1, role: "member" }],
    ];

    const auth = await getAuth();
    expect(auth?.tenant.id).toBe(TENANT_1.id);
  });
});
