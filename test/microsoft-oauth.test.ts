/** Microsoft Graph provider: MIME send (full header control — Graph's JSON
 * path drops List-Unsubscribe), self-minted Message-ID for reply matching,
 * rotated-refresh-token write-back, and reply polling that maps In-Reply-To
 * or falls back to the conversation id. All Graph/token traffic mocked. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  updated: [] as unknown[],
}));

vi.mock("@/db/client", () => {
  function chain() {
    const c: Record<string, unknown> = {};
    for (const m of ["from", "where", "orderBy", "limit"]) c[m] = () => c;
    c.set = (v: unknown) => {
      state.updated.push(v);
      return c;
    };
    c.then = (res: (v: unknown) => unknown) => Promise.resolve(undefined).then(res);
    return c;
  }
  return { db: { update: () => chain(), select: () => chain(), insert: () => chain() } };
});

vi.mock("@/adapters/email/crypto", () => ({
  decryptCredentials: vi.fn(() => ({ refreshToken: "old-rt" })),
  encryptCredentials: vi.fn((v: unknown) => `enc:${JSON.stringify(v)}`),
}));

import { microsoftOauthProvider, microsoftOauthConfig } from "@/adapters/email/microsoft-oauth";
import { listEmailProviders } from "@/adapters/email/registry";
import type { EmailConnection } from "@/adapters/email/types";

const CONN = {
  id: "c1",
  tenantId: "t1",
  provider: "microsoft_oauth",
  fromEmail: "jc.gr@initesports.com",
  fromName: "JC",
  credentialsEncrypted: "enc:old",
  status: "active",
} as unknown as EmailConnection;

const fetchMock = vi.fn();

function tokenResponse(overrides: Record<string, unknown> = {}) {
  return new Response(JSON.stringify({ access_token: "at-1", refresh_token: "old-rt", ...overrides }), {
    status: 200,
  });
}

beforeEach(() => {
  state.updated = [];
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("MICROSOFT_CLIENT_ID", "cid");
  vi.stubEnv("MICROSOFT_CLIENT_SECRET", "csecret");
  vi.stubEnv("MICROSOFT_TENANT_ID", "");
});

describe("config", () => {
  it("throws without env vars, defaults tenant to common", () => {
    vi.stubEnv("MICROSOFT_CLIENT_ID", "");
    expect(() => microsoftOauthConfig()).toThrow(/not configured/);
    vi.stubEnv("MICROSOFT_CLIENT_ID", "cid");
    expect(microsoftOauthConfig().tokenUrl).toContain("/common/");
  });
});

describe("registry", () => {
  it("has all three providers registered", () => {
    expect(listEmailProviders().map((p) => p.type).sort()).toEqual([
      "gmail_oauth",
      "microsoft_oauth",
      "smtp",
    ]);
  });
});

describe("token refresh", () => {
  it("writes a ROTATED refresh token back to the connection row", async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse({ refresh_token: "new-rt" }))
      .mockResolvedValueOnce(new Response("{}", { status: 200 })); // /me
    const result = await microsoftOauthProvider.testConnection(CONN);
    expect(result.ok).toBe(true);
    expect(state.updated).toHaveLength(1);
    expect(state.updated[0]).toEqual({
      credentialsEncrypted: `enc:${JSON.stringify({ refreshToken: "new-rt" })}`,
    });
  });

  it("does not touch the row when the token is unchanged", async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    await microsoftOauthProvider.testConnection(CONN);
    expect(state.updated).toHaveLength(0);
  });

  it("surfaces token-endpoint failures as a testConnection error", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error_description: "AADSTS70008: expired" }), { status: 400 }),
    );
    const result = await microsoftOauthProvider.testConnection(CONN);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("AADSTS70008");
  });
});

describe("send", () => {
  it("sends raw MIME with our headers and mints the Message-ID", async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(new Response(null, { status: 202 })) // sendMail
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ value: [{ id: "graph-id", conversationId: "conv-1" }] }), {
          status: 200,
        }),
      );

    const result = await microsoftOauthProvider.send(CONN, {
      to: "myra@kettering.edu",
      subject: "sim racing in the new lab",
      text: "plain body",
      html: "<p>html body</p>",
      headers: { "List-Unsubscribe": "<https://x/u/t1>" },
    });

    // Second fetch call is sendMail: base64 MIME in the body.
    const sendCall = fetchMock.mock.calls[1];
    expect(String(sendCall[0])).toContain("/me/sendMail");
    const mime = Buffer.from(sendCall[1].body as string, "base64").toString("utf8");
    expect(mime).toContain("List-Unsubscribe: <https://x/u/t1>");
    expect(mime).toContain('"JC" <jc.gr@initesports.com>');
    expect(mime).toMatch(/Message-ID: <pc-[0-9a-f-]+@initesports\.com>/);
    expect(mime).toContain("plain body");
    expect(mime).toContain("<p>html body</p>");

    expect(result.messageIdHeader).toMatch(/^<pc-.*@initesports\.com>$/);
    expect(result.providerMessageId).toBe("graph-id");
    expect(result.providerThreadId).toBe("conv-1");
  });

  it("keeps the minted Message-ID when the sent-items lookup misses", async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(new Response(null, { status: 202 }))
      .mockResolvedValueOnce(new Response("{}", { status: 500 }));
    const result = await microsoftOauthProvider.send(CONN, {
      to: "a@b.c",
      subject: "s",
      text: "t",
      html: "<p>h</p>",
    });
    expect(result.messageIdHeader).toMatch(/^<pc-/);
    expect(result.providerMessageId).toBe("");
  });

  it("throws on a rejected sendMail so send-email.ts records the failure", async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(new Response("ErrorAccessDenied", { status: 403 }));
    await expect(
      microsoftOauthProvider.send(CONN, { to: "a@b.c", subject: "s", text: "t", html: "h" }),
    ).rejects.toThrow(/HTTP 403/);
  });
});

describe("pollReplies", () => {
  it("maps In-Reply-To, keeps conversation-only matches, drops unrelated inbound", async () => {
    fetchMock.mockResolvedValueOnce(tokenResponse()).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          value: [
            {
              internetMessageId: "<r1@kettering.edu>",
              conversationId: "conv-1",
              subject: "Re: sim racing",
              bodyPreview: "Sounds interesting",
              receivedDateTime: "2026-07-30T12:00:00Z",
              from: { emailAddress: { name: "Myra Lumpkin", address: "myra@kettering.edu" } },
              internetMessageHeaders: [{ name: "In-Reply-To", value: "<pc-abc@initesports.com>" }],
            },
            {
              // No In-Reply-To header but Graph threads it into a known conversation.
              conversationId: "conv-2",
              subject: "Re: budget",
              bodyPreview: "ok",
              from: { emailAddress: { address: "x@y.z" } },
            },
            {
              // Unsolicited inbound: no reply handle at all.
              subject: "Newsletter",
              bodyPreview: "spam",
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const replies = await microsoftOauthProvider.pollReplies!(CONN, new Date("2026-07-30T00:00:00Z"));
    expect(replies).toHaveLength(2);
    expect(replies[0]).toMatchObject({
      inReplyToMessageId: "<pc-abc@initesports.com>",
      providerThreadId: "conv-1",
      from: "Myra Lumpkin <myra@kettering.edu>",
      snippet: "Sounds interesting",
    });
    expect(replies[1]).toMatchObject({ providerThreadId: "conv-2", from: "x@y.z" });

    const listUrl = String(fetchMock.mock.calls[1][0]);
    expect(listUrl).toContain("/me/mailFolders/inbox/messages");
    expect(listUrl).toContain(encodeURIComponent("receivedDateTime ge 2026-07-30T00:00:00.000Z"));
  });
});
