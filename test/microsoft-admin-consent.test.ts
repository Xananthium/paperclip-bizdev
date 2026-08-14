/** The Microsoft callback serves two different visitors: the tenant owner
 * finishing a per-user OAuth exchange (needs auth), and a customer's M365
 * admin bounced back from login.microsoftonline.com/…/adminconsent with no
 * CRM session at all (must NOT need auth — the Init Esports admin landed on
 * a bare 401 JSON page and read it as a failed approval, 2026-08-14). */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/db/client", () => ({
  db: { insert: () => ({ values: () => Promise.resolve() }) },
}));

vi.mock("@/auth/session", () => ({
  requireAuth: vi.fn(() => {
    throw new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
  }),
}));

import { GET } from "../app/api/oauth/microsoft/callback/route";

const CTX = { params: Promise.resolve({}) };
const BASE = "https://crm.digitaldisconnections.com/api/oauth/microsoft/callback";

describe("admin-consent landing", () => {
  it("shows a human success page, unauthenticated, when consent was granted", async () => {
    const res = await GET(new Request(`${BASE}?admin_consent=True&tenant=abc-123`), CTX);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain("Approval received");
    expect(html).toContain("Connect Microsoft");
  });

  it("shows a human failure page when the admin declined", async () => {
    const res = await GET(
      new Request(`${BASE}?admin_consent=False&error=consent_required&error_description=AADSTS65004%3A+declined`),
      CTX,
    );
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain("Approval not completed");
    expect(html).toContain("AADSTS65004");
  });

  it("escapes markup in Microsoft's error_description", async () => {
    const res = await GET(
      new Request(`${BASE}?admin_consent=False&error_description=${encodeURIComponent("<script>alert(1)</script>")}`),
      CTX,
    );
    const html = await res.text();
    expect(html).not.toContain("<script>alert(1)</script>");
  });

  it("still requires auth for the per-user code exchange", async () => {
    const res = await GET(new Request(`${BASE}?code=abc&state=xyz`), CTX);
    expect(res.status).toBe(401);
  });

  it("routes a code+admin_consent combination to the authed exchange, not the static page", async () => {
    const res = await GET(new Request(`${BASE}?admin_consent=True&code=abc&state=xyz`), CTX);
    expect(res.status).toBe(401);
  });
});
