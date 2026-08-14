/** IMAP verification at connect time — a typo'd IMAP host used to save as an
 * "active" connection and only surface later as a poller lastError, so reply
 * tracking silently did nothing. testConnection now verifies the IMAP login
 * (fail-fast timeouts) whenever imap settings are supplied. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  creds: {} as Record<string, unknown>,
  imapOpts: null as Record<string, unknown> | null,
  imapConnectError: null as Error | null,
  imapConstructed: 0,
}));

vi.mock("imapflow", () => ({
  ImapFlow: class {
    constructor(opts: Record<string, unknown>) {
      state.imapConstructed += 1;
      state.imapOpts = opts;
    }
    async connect() {
      if (state.imapConnectError) throw state.imapConnectError;
    }
    async logout() {}
  },
}));

vi.mock("nodemailer", () => ({
  default: { createTransport: () => ({ verify: async () => true }) },
}));

vi.mock("@/adapters/email/crypto", () => ({
  decryptCredentials: () => state.creds,
  encryptCredentials: (v: unknown) => JSON.stringify(v),
}));

vi.mock("@/lib/net-guard", () => ({
  assertPublicHost: async () => {},
}));

import { smtpProvider } from "../src/adapters/email/smtp";
import type { EmailConnection } from "../src/adapters/email/types";

const CONNECTION = { credentialsEncrypted: "irrelevant" } as EmailConnection;

const BASE_CREDS = {
  host: "smtp.example.com",
  port: 587,
  secure: false,
  user: "jc@example.com",
  pass: "app-password",
};

beforeEach(() => {
  state.creds = { ...BASE_CREDS };
  state.imapOpts = null;
  state.imapConnectError = null;
  state.imapConstructed = 0;
});

describe("smtp testConnection IMAP verification", () => {
  it("skips IMAP entirely when no imap settings are supplied", async () => {
    const result = await smtpProvider.testConnection(CONNECTION);
    expect(result.ok).toBe(true);
    expect(state.imapConstructed).toBe(0);
  });

  it("verifies the IMAP login with fail-fast timeouts when supplied", async () => {
    state.creds = { ...BASE_CREDS, imap: { host: "imap.example.com", port: 993, secure: true } };
    const result = await smtpProvider.testConnection(CONNECTION);
    expect(result.ok).toBe(true);
    expect(state.imapConstructed).toBe(1);
    expect(state.imapOpts).toMatchObject({
      host: "imap.example.com",
      port: 993,
      secure: true,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
  });

  it("fails the whole connect with an IMAP-prefixed error when the IMAP login fails", async () => {
    state.creds = { ...BASE_CREDS, imap: { host: "imap.typo.example", port: 993, secure: true } };
    state.imapConnectError = new Error("connect ECONNREFUSED 1.2.3.4:993");
    const result = await smtpProvider.testConnection(CONNECTION);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/^IMAP \(reply tracking\): /);
    expect(result.error).toContain("ECONNREFUSED");
  });
});
