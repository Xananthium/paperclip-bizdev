/** SMTP connect flow — the three fixes that turned "the button does nothing"
 * into a diagnosable failure:
 * 1. transport timeouts: nodemailer's ~2-minute connection default made a
 *    firewalled outbound port look like a hang; 10s fails fast.
 * 2. failed connections leave no residue: the settings page has no delete
 *    control, so a persisted error row lived forever (and the customer doc
 *    always promised failed connections aren't saved).
 * 3. error payloads render as sentences, not `[object Object]` (zod flatten)
 *    or raw `ETIMEDOUT` strings. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { transportOptions } from "../src/adapters/email/smtp";
import { describeConnectError } from "../src/lib/connect-error";

const TENANT_ID = "11d93e3d-6d2f-4cc3-af94-d9970baec2ab";
const CONNECTION_ID = "40a31e5d-b7ff-45ac-b82e-829bb97b53d1";

const state = vi.hoisted(() => ({
  testResult: { ok: true } as { ok: boolean; error?: string },
  deleted: [] as unknown[],
  updated: [] as unknown[],
}));

vi.mock("@/db/client", () => ({
  sql: {},
  db: {
    insert: () => ({
      values: (v: Record<string, unknown>) => ({
        returning: async () => [{ id: CONNECTION_ID, ...v }],
      }),
    }),
    delete: () => ({
      where: async (w: unknown) => {
        state.deleted.push(w);
        return [];
      },
    }),
    update: () => ({
      set: (s: unknown) => ({
        where: async () => {
          state.updated.push(s);
          return [];
        },
      }),
    }),
  },
}));

vi.mock("@/auth/session", () => ({
  requireAuth: vi.fn(async () => ({
    user: { id: "u1", email: "owner@example.com", name: "Owner" },
    tenant: { id: TENANT_ID, slug: "acme", name: "Acme", branding: {}, settings: {}, createdAt: new Date() },
    role: "owner" as const,
  })),
}));

vi.mock("@/adapters/email/crypto", () => ({
  encryptCredentials: (v: unknown) => JSON.stringify(v),
}));

vi.mock("@/adapters/email/registry", () => ({
  requireEmailProvider: () => ({
    testConnection: async () => state.testResult,
  }),
}));

import { POST } from "../app/api/connections/route";

function connectRequest(): Request {
  return new Request("http://localhost/api/connections", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      provider: "smtp",
      fromEmail: "jamal@example.com",
      host: "smtp.example.com",
      port: 587,
      secure: false,
      user: "jamal@example.com",
      pass: "app-password",
    }),
  });
}

const EMPTY_CTX = { params: Promise.resolve({}) };

beforeEach(() => {
  state.testResult = { ok: true };
  state.deleted = [];
  state.updated = [];
});

describe("transportOptions", () => {
  it("pins fail-fast timeouts so a blocked port can't hang the connect button", () => {
    const opts = transportOptions({
      host: "smtp.example.com",
      port: 587,
      secure: false,
      user: "u",
      pass: "p",
    });
    expect(opts.connectionTimeout).toBe(10_000);
    expect(opts.greetingTimeout).toBe(10_000);
    expect(opts.socketTimeout).toBe(15_000);
  });
});

describe("POST /api/connections", () => {
  it("deletes the row when the live verify fails — no error residue", async () => {
    state.testResult = { ok: false, error: "connect ETIMEDOUT 1.2.3.4:587" };
    const res = await POST(connectRequest(), EMPTY_CTX);
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error).toBe("connection_test_failed");
    expect(state.deleted.length).toBe(1);
    expect(state.updated.length).toBe(0);
  });

  it("keeps the row and returns ok on a successful verify", async () => {
    const res = await POST(connectRequest(), EMPTY_CTX);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true, id: CONNECTION_ID });
    expect(state.deleted.length).toBe(0);
  });
});

describe("describeConnectError", () => {
  it("flattens zod details into field sentences instead of [object Object]", () => {
    const msg = describeConnectError({
      error: "invalid_request",
      details: { formErrors: [], fieldErrors: { host: ["Required"], port: ["Expected number"] } },
    });
    expect(msg).toBe("host: Required · port: Expected number");
  });

  it("maps timeouts to the blocked-outbound-SMTP explanation", () => {
    const msg = describeConnectError({
      error: "connection_test_failed",
      details: "connect ETIMEDOUT 74.6.143.25:587",
    });
    expect(msg).toMatch(/blocks outbound SMTP/);
    expect(msg).toContain("ETIMEDOUT");
  });

  it("maps auth rejections to the app-password hint", () => {
    const msg = describeConnectError({
      error: "connection_test_failed",
      details: "535-5.7.8 Username and Password not accepted",
    });
    expect(msg).toMatch(/app password/);
  });

  it("maps TLS mismatches to the port pairing hint", () => {
    const msg = describeConnectError({
      error: "connection_test_failed",
      details: "Must issue a STARTTLS command first",
    });
    expect(msg).toMatch(/587.*465|465.*587/);
  });

  it("maps IMAP auth failures to the reply-tracking username hint", () => {
    const msg = describeConnectError({
      error: "connection_test_failed",
      details: "IMAP (reply tracking): Invalid credentials (Failure)",
    });
    expect(msg).toMatch(/Sending works/);
    expect(msg).toMatch(/IMAP login/);
  });

  it("maps IMAP reachability failures to the imap-host hint", () => {
    const msg = describeConnectError({
      error: "connection_test_failed",
      details: "IMAP (reply tracking): connect ECONNREFUSED 1.2.3.4:993",
    });
    expect(msg).toMatch(/Sending works/);
    expect(msg).toMatch(/imap\.gmail\.com/);
  });

  it("falls back sanely on junk", () => {
    expect(describeConnectError(null)).toBe("Failed to connect");
    expect(describeConnectError({})).toBe("Failed to connect");
    expect(describeConnectError({ error: "owner_required" })).toBe("owner_required");
  });
});
