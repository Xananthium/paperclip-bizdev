/** withOwner — the role gate on tenant-wide mutations. Before this, ANY
 * member could approve outbound email, add email connections, or rewrite
 * settings; the customer-facing promise is that only the tenant owner can.
 * requireAuth is mocked so the test drives the two roles straight through
 * the wrapper. */
import { describe, expect, it, vi } from "vitest";

const requireAuth = vi.fn();
vi.mock("@/auth/session", () => ({
  requireAuth: () => requireAuth(),
}));

import { withOwner } from "@/auth/api";

function authAs(role: "owner" | "member") {
  requireAuth.mockResolvedValueOnce({
    user: { id: "u1", email: "u@x.co", name: null },
    tenant: { id: "t1" },
    role,
  });
}

const okHandler = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));

describe("withOwner", () => {
  it("passes an owner through to the handler", async () => {
    authAs("owner");
    const res = await withOwner(okHandler)(new Request("http://x/api"), {
      params: Promise.resolve({}),
    });
    expect(res.status).toBe(200);
    expect(okHandler).toHaveBeenCalled();
  });

  it("gives a member 403 owner_required and never runs the handler", async () => {
    okHandler.mockClear();
    authAs("member");
    const res = await withOwner(okHandler)(new Request("http://x/api"), {
      params: Promise.resolve({}),
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "owner_required" });
    expect(okHandler).not.toHaveBeenCalled();
  });

  it("still 401s an unauthenticated caller", async () => {
    requireAuth.mockRejectedValueOnce(
      new Response(JSON.stringify({ error: "unauthenticated" }), { status: 401 }),
    );
    const res = await withOwner(okHandler)(new Request("http://x/api"), {
      params: Promise.resolve({}),
    });
    expect(res.status).toBe(401);
  });
});
