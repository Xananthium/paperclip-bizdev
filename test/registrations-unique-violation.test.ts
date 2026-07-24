/** POST /api/crm/registrations — unique-violation backstop.
 *
 * drizzle-orm@0.45.2's postgres-js adapter wraps a unique-violation thrown
 * by db.insert(...) in its own error object: the real Postgres error (with
 * `code: "23505"`) is nested at `err.cause`, not on `err` directly. The
 * route's catch block previously checked only the top-level `err.code`,
 * which is never true for a real unique-violation, so the intended 409
 * DUPLICATE_ACTIVE_OPPORTUNITY response fell through to `throw err` and
 * surfaced as a generic 500 instead. This locks in the fix (extractPgErrorCode
 * checking both `err.code` and `err.cause.code`) with a drizzle-shaped
 * mock error, and a flat-shaped one for robustness against other drivers. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const TENANT_ID = "11d93e3d-6d2f-4cc3-af94-d9970baec2ab";
const USER_ID = "40a31e5d-b7ff-45ac-b82e-829bb97b53d1";
const SCHOOL_ID = "19d4b69d-681b-4e6a-afb5-9e216364a7fa";
const EXISTING_REGISTRATION_USER_ID = "833ccb65-2074-48af-83d7-6cc928bd731f";

const state = vi.hoisted(() => ({
  activeRegistration: null as null | Record<string, unknown>,
  insertError: null as unknown,
}));

vi.mock("@/db/client", () => ({
  sql: {},
  db: {
    select: () => ({
      from: () => ({
        // schools existence check: db.select({id}).from(schools).where(...)
        where: async () => [{ id: SCHOOL_ID }],
        // findActiveRegistration: .from(protectedAccounts).innerJoin(users, ...).where(...)
        innerJoin: () => ({
          where: async () => (state.activeRegistration ? [state.activeRegistration] : []),
        }),
      }),
    }),
    insert: () => ({
      values: () => ({
        returning: async () => {
          if (state.insertError) throw state.insertError;
          return [{ id: "new-registration-id" }];
        },
      }),
    }),
  },
}));

vi.mock("@/auth/session", () => ({
  requireAuth: vi.fn(async () => ({
    user: { id: USER_ID, email: "rep@example.com", name: "Rep" },
    tenant: { id: TENANT_ID, slug: "acme", name: "Acme", branding: {}, settings: {}, createdAt: new Date() },
    role: "member" as const,
  })),
}));

vi.mock("@/activity/emit", () => ({
  emitActivity: vi.fn(async () => undefined),
}));

import { POST } from "../app/api/crm/registrations/route";

function registerRequest(schoolId: string): Request {
  return new Request("http://localhost/api/crm/registrations", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ schoolId }),
  });
}

// withAuth's returned handler type requires a route ctx argument (Next.js's
// dynamic-route params); this route has none, so an empty resolved map.
const EMPTY_CTX = { params: Promise.resolve({}) };

beforeEach(() => {
  state.activeRegistration = null;
  state.insertError = null;
});

describe("POST /api/crm/registrations — unique-violation backstop", () => {
  it("returns 409 DUPLICATE_ACTIVE_OPPORTUNITY when the insert fails with a drizzle-wrapped unique_violation (err.cause.code)", async () => {
    state.activeRegistration = {
      protectedByUserId: EXISTING_REGISTRATION_USER_ID,
      protectedByName: "Existing Rep",
      protectedByEmail: "existing@example.com",
      status: "pending_review",
      registeredAt: new Date(),
      protectionExpiresAt: new Date(),
    };
    // Shape produced by drizzle-orm@0.45.2 + postgres-js: no top-level
    // .code, real Postgres error nested at .cause.
    state.insertError = Object.assign(new Error("insert into protected_accounts ... violates unique constraint"), {
      cause: Object.assign(new Error("duplicate key value violates unique constraint"), {
        code: "23505",
      }),
    });

    const res = await POST(registerRequest(SCHOOL_ID), EMPTY_CTX);

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("DUPLICATE_ACTIVE_OPPORTUNITY");
    expect(body.existing).toMatchObject({ protectedByUserId: EXISTING_REGISTRATION_USER_ID });
  });

  it("returns 409 DUPLICATE_ACTIVE_OPPORTUNITY when the error carries a flat top-level .code (robustness fallback)", async () => {
    state.activeRegistration = {
      protectedByUserId: EXISTING_REGISTRATION_USER_ID,
      protectedByName: "Existing Rep",
      protectedByEmail: "existing@example.com",
      status: "accepted",
      registeredAt: new Date(),
      protectionExpiresAt: new Date(),
    };
    state.insertError = Object.assign(new Error("duplicate key value violates unique constraint"), {
      code: "23505",
    });

    const res = await POST(registerRequest(SCHOOL_ID), EMPTY_CTX);

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("DUPLICATE_ACTIVE_OPPORTUNITY");
  });

  it("re-throws (500 via withAuth) for an unrelated error code, e.g. a foreign-key violation", async () => {
    state.insertError = Object.assign(new Error("insert or update violates foreign key constraint"), {
      cause: Object.assign(new Error("foreign key violation"), { code: "23503" }),
    });

    const res = await POST(registerRequest(SCHOOL_ID), EMPTY_CTX);

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe("internal_error");
  });

  it("creates the registration and returns it when the insert succeeds", async () => {
    const res = await POST(registerRequest(SCHOOL_ID), EMPTY_CTX);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.registration).toMatchObject({ id: "new-registration-id" });
  });
});
