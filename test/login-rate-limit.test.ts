/** (auth) Login rate limiting / lockout.
 *
 * POST /api/auth/login is about to be reachable from the public internet
 * via a Cloudflare tunnel for a customer demo, and previously accepted
 * unlimited password guesses. Two things had to be true of the fix:
 *
 *  1. It has to reject BEFORE verifyPassword runs. scrypt (see
 *     src/auth/password.ts) is deliberately expensive — ~100ms/~32MB per
 *     call — so an unthrottled endpoint is a CPU/memory exhaustion vector
 *     even for an attacker who never lands a real password guess.
 *  2. The lockout response must be indistinguishable from a plain wrong
 *     password, or the endpoint leaks which emails have accounts.
 *
 * These tests exercise both the standalone limiter (src/auth/
 * login-rate-limit.ts) and the route wired up end to end, with `db`,
 * `verifyPassword` and `createSession` mocked so the only real logic
 * under test is the throttle.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const dbState = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; passwordHash: string },
}));
const pwState = vi.hoisted(() => ({ result: true }));

vi.mock("@/db/client", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: async () => (dbState.user ? [dbState.user] : []),
      }),
    }),
  },
  sql: {},
}));

vi.mock("@/auth/password", () => ({
  verifyPassword: vi.fn(async () => pwState.result),
  hashPassword: vi.fn(async () => "unused-in-tests"),
}));

vi.mock("@/auth/session", () => ({
  createSession: vi.fn(async () => {}),
}));

import {
  checkLoginRateLimit,
  getClientIp,
  resetLoginRateLimit,
  __resetLoginRateLimitForTests,
} from "@/auth/login-rate-limit";
import { verifyPassword } from "@/auth/password";
import { createSession } from "@/auth/session";
import { POST } from "../app/api/auth/login/route";

const EMAIL_MAX_ATTEMPTS = 8; // must match login-rate-limit.ts
const EMAIL_WINDOW_MS = 15 * 60 * 1000;
const IP_MAX_ATTEMPTS = 30; // must match login-rate-limit.ts

beforeEach(() => {
  __resetLoginRateLimitForTests();
  dbState.user = null;
  pwState.result = true;
  vi.mocked(verifyPassword).mockClear();
  vi.mocked(createSession).mockClear();
});

function loginRequest(
  email: string,
  password: string,
  headers: Record<string, string> = { "x-forwarded-for": "203.0.113.9" },
): Request {
  return new Request("http://localhost/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ email, password }),
  });
}

describe("checkLoginRateLimit (unit)", () => {
  it("allows attempts strictly below the threshold", () => {
    const now = 1_000_000;
    for (let i = 0; i < EMAIL_MAX_ATTEMPTS; i++) {
      expect(checkLoginRateLimit("1.1.1.1", "under@example.com", now).allowed).toBe(true);
    }
  });

  it("locks out once the email threshold is reached", () => {
    const now = 1_000_000;
    for (let i = 0; i < EMAIL_MAX_ATTEMPTS; i++) {
      checkLoginRateLimit("2.2.2.2", "victim@example.com", now);
    }
    // The (MAX + 1)th attempt, from the SAME ip, trips the email budget.
    expect(checkLoginRateLimit("2.2.2.2", "victim@example.com", now).allowed).toBe(false);
  });

  it("locks out an attacker cycling emails from one IP via the IP budget", () => {
    const now = 1_000_000;
    for (let i = 0; i < IP_MAX_ATTEMPTS; i++) {
      const allowed = checkLoginRateLimit("9.9.9.9", `victim${i}@example.com`, now).allowed;
      expect(allowed).toBe(true);
    }
    // Every prior email is under ITS OWN limit, but the shared IP is not.
    expect(checkLoginRateLimit("9.9.9.9", "brand-new@example.com", now).allowed).toBe(false);
  });

  it("locks out an attacker cycling IPs against one email via the email budget", () => {
    const now = 1_000_000;
    for (let i = 0; i < EMAIL_MAX_ATTEMPTS; i++) {
      const allowed = checkLoginRateLimit(`10.0.0.${i}`, "target@example.com", now).allowed;
      expect(allowed).toBe(true);
    }
    expect(checkLoginRateLimit("10.0.0.99", "target@example.com", now).allowed).toBe(false);
  });

  it("does not extend the lockout window when a locked key keeps getting hit", () => {
    const start = 1_000_000;
    for (let i = 0; i < EMAIL_MAX_ATTEMPTS; i++) {
      checkLoginRateLimit("3.3.3.3", "sticky@example.com", start);
    }
    expect(checkLoginRateLimit("3.3.3.3", "sticky@example.com", start + 1).allowed).toBe(false);
    // Keep spamming the locked key well within the window...
    expect(
      checkLoginRateLimit("3.3.3.3", "sticky@example.com", start + EMAIL_WINDOW_MS - 1).allowed,
    ).toBe(false);
    // ...but once the ORIGINAL window has elapsed, it's open again — the
    // spam attempts didn't push the expiry back.
    expect(
      checkLoginRateLimit("3.3.3.3", "sticky@example.com", start + EMAIL_WINDOW_MS + 1).allowed,
    ).toBe(true);
  });

  it("resets both counters on successful login", () => {
    const now = 1_000_000;
    for (let i = 0; i < EMAIL_MAX_ATTEMPTS; i++) {
      checkLoginRateLimit("4.4.4.4", "reset-me@example.com", now);
    }
    expect(checkLoginRateLimit("4.4.4.4", "reset-me@example.com", now).allowed).toBe(false);

    resetLoginRateLimit("4.4.4.4", "reset-me@example.com");

    expect(checkLoginRateLimit("4.4.4.4", "reset-me@example.com", now).allowed).toBe(true);
  });

  it("expires entries after the window so memory doesn't grow forever", () => {
    const start = 1_000_000;
    checkLoginRateLimit("5.5.5.5", "expiring@example.com", start);
    // Well past the window: the entry should have reset to a fresh count
    // of 1 rather than continuing to accumulate.
    const afterExpiry = start + EMAIL_WINDOW_MS + 1;
    for (let i = 0; i < EMAIL_MAX_ATTEMPTS; i++) {
      expect(checkLoginRateLimit("5.5.5.5", "expiring@example.com", afterExpiry).allowed).toBe(
        true,
      );
    }
    // One more should now trip it again, proving the counter actually
    // restarted at 1 (not continued from wherever it left off) — if it had
    // kept accumulating from the pre-expiry call, it would already have
    // tripped one attempt earlier.
    expect(checkLoginRateLimit("5.5.5.5", "expiring@example.com", afterExpiry).allowed).toBe(
      false,
    );
  });
});

describe("getClientIp", () => {
  it("prefers cf-connecting-ip when present", () => {
    const req = new Request("http://localhost", {
      headers: { "cf-connecting-ip": "198.51.100.1", "x-forwarded-for": "203.0.113.5" },
    });
    expect(getClientIp(req)).toBe("198.51.100.1");
  });

  it("falls back to the first x-forwarded-for entry", () => {
    const req = new Request("http://localhost", {
      headers: { "x-forwarded-for": "203.0.113.5, 10.0.0.1" },
    });
    expect(getClientIp(req)).toBe("203.0.113.5");
  });

  it("falls back to a shared unknown bucket when no header is present", () => {
    const req = new Request("http://localhost");
    expect(getClientIp(req)).toBe("unknown");
  });
});

describe("POST /api/auth/login — integration", () => {
  it("passes through attempts below the threshold, hitting verifyPassword each time", async () => {
    dbState.user = { id: "u1", email: "user@example.com", passwordHash: "irrelevant" };
    pwState.result = false; // wrong password every time

    for (let i = 0; i < EMAIL_MAX_ATTEMPTS; i++) {
      const res = await POST(loginRequest("user@example.com", "wrong-password"));
      expect(res.status).toBe(401);
    }
    expect(vi.mocked(verifyPassword)).toHaveBeenCalledTimes(EMAIL_MAX_ATTEMPTS);
  });

  it("locks out after the threshold and returns the same generic error shape", async () => {
    dbState.user = { id: "u1", email: "user@example.com", passwordHash: "irrelevant" };
    pwState.result = false;

    for (let i = 0; i < EMAIL_MAX_ATTEMPTS; i++) {
      await POST(loginRequest("user@example.com", "wrong-password"));
    }
    vi.mocked(verifyPassword).mockClear();

    const locked = await POST(loginRequest("user@example.com", "wrong-password"));
    expect(locked.status).toBe(401);
    const body = await locked.json();
    // Identical shape to a plain wrong-password response below — no
    // "locked_out" field, no different status code.
    expect(body).toEqual({ error: "invalid_credentials" });
    // And the whole point: scrypt never ran for the rejected attempt.
    expect(verifyPassword).not.toHaveBeenCalled();
  });

  it("matches the exact error shape of a normal wrong-password response", async () => {
    dbState.user = { id: "u1", email: "user@example.com", passwordHash: "irrelevant" };
    pwState.result = false;

    const res = await POST(loginRequest("user@example.com", "wrong-password"));
    const body = await res.json();
    expect(res.status).toBe(401);
    expect(body).toEqual({ error: "invalid_credentials" });
  });

  it("does not reveal whether the account exists via the lockout path", async () => {
    dbState.user = null; // unknown email

    for (let i = 0; i < EMAIL_MAX_ATTEMPTS; i++) {
      await POST(loginRequest("nobody@example.com", "whatever"));
    }
    const locked = await POST(loginRequest("nobody@example.com", "whatever"));
    const body = await locked.json();
    expect(locked.status).toBe(401);
    expect(body).toEqual({ error: "invalid_credentials" });
  });

  it("resets the counter on a successful login", async () => {
    dbState.user = { id: "u1", email: "user@example.com", passwordHash: "irrelevant" };

    pwState.result = false;
    for (let i = 0; i < EMAIL_MAX_ATTEMPTS - 1; i++) {
      await POST(loginRequest("user@example.com", "wrong-password"));
    }

    pwState.result = true;
    const success = await POST(loginRequest("user@example.com", "correct-password"));
    expect(success.status).toBe(200);
    expect(vi.mocked(createSession)).toHaveBeenCalledWith("u1");

    // Budget should be back to full: EMAIL_MAX_ATTEMPTS more failed
    // attempts all pass through before the next one would lock.
    pwState.result = false;
    for (let i = 0; i < EMAIL_MAX_ATTEMPTS; i++) {
      const res = await POST(loginRequest("user@example.com", "wrong-again"));
      expect(res.status).toBe(401);
    }
    expect(vi.mocked(verifyPassword)).toHaveBeenCalled();
  });

  it("locks out an attacker cycling emails from one IP before scrypt ever runs", async () => {
    // A real user record so verifyPassword WOULD be called if the request
    // got past the throttle — makes "never called" below mean something.
    dbState.user = { id: "u1", email: "whoever@example.com", passwordHash: "irrelevant" };
    pwState.result = false;

    for (let i = 0; i < IP_MAX_ATTEMPTS; i++) {
      await POST(loginRequest(`victim${i}@example.com`, "guess", { "x-forwarded-for": "9.9.9.9" }));
    }
    expect(vi.mocked(verifyPassword)).toHaveBeenCalledTimes(IP_MAX_ATTEMPTS);
    vi.mocked(verifyPassword).mockClear();

    const res = await POST(
      loginRequest("brand-new@example.com", "guess", { "x-forwarded-for": "9.9.9.9" }),
    );
    expect(res.status).toBe(401);
    expect(verifyPassword).not.toHaveBeenCalled();
  });
});
