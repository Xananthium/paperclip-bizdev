/** Failures are cached briefly; successes are not.
 *
 * A single 30-day TTL meant a 403 was remembered for a month, so every
 * retry inside that window skipped the network and returned the same
 * failure. Seventeen schools were marked unreachable and, from the system's
 * point of view, could never recover — the fix for the crawl would have
 * looked like it did nothing.
 *
 * The 30-day success TTL is deliberately unchanged; test/crawler-cache.test.ts
 * guards that and the legacy-row rule.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeFetchStub } from "./helpers/http";

const state = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  writes: [] as Record<string, unknown>[],
}));

vi.mock("@/db/client", () => ({
  sql: {},
  db: {
    select: () => ({ from: () => ({ where: async () => state.rows }) }),
    insert: () => ({
      values: (v: Record<string, unknown>) => {
        state.writes.push(v);
        return { onConflictDoUpdate: async () => undefined };
      },
    }),
  },
}));
vi.mock("@/crawler/rate-limit", () => ({ acquireDomainSlot: vi.fn(async () => {}) }));
vi.mock("@/crawler/robots", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/crawler/robots")>()),
  getDomainState: async () => ({ blocked: false, robotsTxt: null, crawlDelayMs: 0 }),
  isAllowed: () => true,
}));

import { fetchPage } from "@/crawler/fetch";

const URL_UNDER_TEST = "https://example.edu/staff";
const DAY = 24 * 60 * 60 * 1000;

/** A cached failure row: textContent null is how a failure is stored. */
function failureRow(statusCode: number, ageDays: number): Record<string, unknown> {
  return {
    domain: "example.edu",
    url: URL_UNDER_TEST,
    urlHash: "stub",
    statusCode,
    title: null,
    textContent: null,
    links: [],
    mailtos: [],
    fetchedAt: new Date(Date.now() - ageDays * DAY),
  };
}

function successRow(ageDays: number): Record<string, unknown> {
  return {
    ...failureRow(200, ageDays),
    title: "Staff",
    textContent: "cached body",
  };
}

const HTML = `<html><head><title>Live</title></head><body>fresh</body></html>`;

function stubOk() {
  const stub = makeFetchStub(() => ({
    body: HTML,
    headers: { "content-type": "text/html" },
  }));
  vi.stubGlobal("fetch", stub.fetch);
  return stub;
}

beforeEach(() => {
  state.rows = [];
  state.writes = [];
  vi.unstubAllGlobals();
});

describe("failure TTLs by status class", () => {
  it("re-fetches a 5-day-old 403 — policy changes, and the athletics fix depends on this", async () => {
    state.rows = [failureRow(403, 5)];
    const stub = stubOk();
    const out = await fetchPage(URL_UNDER_TEST);
    expect(stub.calls).toEqual([URL_UNDER_TEST]);
    expect(out.fromCache).toBe(false);
    expect(out.page?.title).toBe("Live");
  });

  it("still trusts a 1-day-old 403 rather than hammering a WAF", async () => {
    state.rows = [failureRow(403, 1)];
    const stub = stubOk();
    const out = await fetchPage(URL_UNDER_TEST);
    expect(stub.calls).toEqual([]);
    expect(out.fromCache).toBe(true);
    expect(out.failure).toBe("blocked");
  });

  it("re-fetches a timeout (status 0) after a few hours", async () => {
    state.rows = [failureRow(0, 0.5)];
    const stub = stubOk();
    await fetchPage(URL_UNDER_TEST);
    expect(stub.calls).toEqual([URL_UNDER_TEST]);
  });

  it("keeps a 404 cached for days — a missing page stays missing", async () => {
    state.rows = [failureRow(404, 5)];
    const stub = stubOk();
    const out = await fetchPage(URL_UNDER_TEST);
    expect(stub.calls).toEqual([]);
    expect(out.failure).toBe("error");
  });
});

describe("successes are untouched", () => {
  it("still serves a 5-day-old 200 from cache", async () => {
    state.rows = [successRow(5)];
    const stub = stubOk();
    const out = await fetchPage(URL_UNDER_TEST);
    expect(stub.calls).toEqual([]);
    expect(out.fromCache).toBe(true);
    expect(out.page?.text).toBe("cached body");
  });

  it("still serves a 29-day-old 200 from cache", async () => {
    state.rows = [successRow(29)];
    const stub = stubOk();
    expect((await fetchPage(URL_UNDER_TEST)).fromCache).toBe(true);
    expect(stub.calls).toEqual([]);
  });
});

describe("forced refresh", () => {
  it("maxAgeMs: 0 always goes to the network", async () => {
    state.rows = [successRow(1)];
    const stub = stubOk();
    const out = await fetchPage(URL_UNDER_TEST, { maxAgeMs: 0 });
    expect(stub.calls).toEqual([URL_UNDER_TEST]);
    expect(out.fromCache).toBe(false);
  });
});

describe("failure classification", () => {
  it.each([
    [403, "blocked"],
    [401, "blocked"],
    [429, "blocked"],
    [500, "error"],
    [404, "error"],
  ])("reports status %i as failure %s", async (status, failure) => {
    const stub = makeFetchStub(() => ({ body: "nope", status, headers: {} }));
    vi.stubGlobal("fetch", stub.fetch);
    const out = await fetchPage(URL_UNDER_TEST);
    expect(out.failure).toBe(failure);
  });
});

describe("private addresses are never fetched", () => {
  it.each(["http://127.0.0.1/", "http://169.254.169.254/", "https://localhost/x"])(
    "refuses %s without touching the network",
    async (url) => {
      const stub = stubOk();
      const out = await fetchPage(url);
      expect(stub.calls).toEqual([]);
      expect(out.failure).toBe("disallowed");
    },
  );
});
