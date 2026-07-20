/** (g) The crawler's page cache and pre-migration rows.
 *
 * `pages.links` / `pages.mailtos` were added after the table already had
 * rows in it, so every row written before that migration has NULL in both.
 * NULL is not "this page had no links" — it is "we never stored them". The
 * two are indistinguishable from the row alone, and treating NULL as `[]`
 * would make every re-crawl of a pre-migration page yield zero links and
 * zero contacts while reporting a healthy cache hit. The daily job would
 * then return nothing, successfully, forever.
 *
 * So a legacy row must be a cache MISS: fall through to the network and
 * backfill both columns. Every write since stores arrays, so NULL can only
 * ever mean "legacy". */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeFetchStub } from "./helpers/http";

const state = vi.hoisted(() => ({
  /** Rows `db.select()` will return for the next fetchPage call. */
  rows: [] as Record<string, unknown>[],
  /** Values handed to `db.insert().values()`, newest last. */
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

const URL_UNDER_TEST = "https://example.edu/motorsports";

const HTML = `<html><head><title>Motorsports</title></head><body>
  <p>Contact <a href="mailto:racing@example.edu">the team</a>.</p>
  <a href="https://example.edu/motorsports/roster">Roster</a>
</body></html>`;

/** A row as the table stores it. `links`/`mailtos` default to arrays; the
 * legacy shape passes null for both. */
function pageRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    domain: "example.edu",
    url: URL_UNDER_TEST,
    urlHash: "irrelevant — the mock returns this row regardless",
    statusCode: 200,
    title: "Motorsports (cached)",
    textContent: "cached body text",
    links: [{ url: "https://example.edu/cached", label: "Cached" }],
    mailtos: [{ email: "cached@example.edu", context: "cached" }],
    fetchedAt: new Date(),
    ...over,
  };
}

let stub = makeFetchStub(() => undefined);

function serveHtml(): void {
  stub = makeFetchStub(() => ({
    body: HTML,
    headers: { "content-type": "text/html; charset=utf-8" },
  }));
  vi.stubGlobal("fetch", stub.fetch);
}

beforeEach(() => {
  state.rows = [];
  state.writes = [];
  serveHtml();
});

describe("fetchPage cache validity", () => {
  it("serves a fresh, complete row from cache without fetching", async () => {
    state.rows = [pageRow()];
    const result = await fetchPage(URL_UNDER_TEST);

    expect(result.fromCache).toBe(true);
    expect(result.page?.title).toBe("Motorsports (cached)");
    expect(stub.calls).toHaveLength(0);
  });

  it("treats a legacy row with NULL links as a cache MISS", async () => {
    // Fresh by timestamp, so ONLY the NULL columns can force the re-fetch.
    state.rows = [pageRow({ links: null, mailtos: null })];
    const result = await fetchPage(URL_UNDER_TEST);

    expect(result.fromCache).toBe(false);
    expect(stub.calls).toEqual([URL_UNDER_TEST]);
    // And it came back with the real links, not an empty array.
    expect(result.page?.links.length).toBeGreaterThan(0);
    expect(result.page?.mailtos.map((m) => m.email)).toContain("racing@example.edu");
  });

  it("treats NULL in EITHER column as legacy, not just both", async () => {
    for (const legacy of [{ links: null }, { mailtos: null }]) {
      state.rows = [pageRow(legacy)];
      state.writes = [];
      serveHtml();
      const result = await fetchPage(URL_UNDER_TEST);
      expect(result.fromCache).toBe(false);
      expect(stub.calls).toHaveLength(1);
    }
  });

  it("backfills both columns as arrays so the row is never legacy twice", async () => {
    state.rows = [pageRow({ links: null, mailtos: null })];
    await fetchPage(URL_UNDER_TEST);

    const written = state.writes.at(-1)!;
    expect(Array.isArray(written.links)).toBe(true);
    expect(Array.isArray(written.mailtos)).toBe(true);
    expect(written.links).not.toBeNull();
    expect(written.mailtos).not.toBeNull();
  });

  it("writes arrays even when the page genuinely has neither", async () => {
    // The other half of the invariant: an empty page must persist [], not
    // NULL, or it would be re-fetched forever as a phantom legacy row.
    stub = makeFetchStub(() => ({
      body: "<html><head><title>Bare</title></head><body><p>Nothing here.</p></body></html>",
      headers: { "content-type": "text/html" },
    }));
    vi.stubGlobal("fetch", stub.fetch);

    const result = await fetchPage(URL_UNDER_TEST);
    expect(result.page?.links).toEqual([]);
    const written = state.writes.at(-1)!;
    expect(written.links).toEqual([]);
    expect(written.mailtos).toEqual([]);
  });

  it("distinguishes a cached empty page from a legacy row", async () => {
    // Same observable page content — zero links — but one is a genuine
    // answer and the other is missing data. Only the second re-fetches.
    state.rows = [pageRow({ links: [], mailtos: [] })];
    const genuine = await fetchPage(URL_UNDER_TEST);
    expect(genuine.fromCache).toBe(true);
    expect(genuine.page?.links).toEqual([]);
    expect(stub.calls).toHaveLength(0);

    state.rows = [pageRow({ links: null, mailtos: null })];
    serveHtml();
    const legacy = await fetchPage(URL_UNDER_TEST);
    expect(legacy.fromCache).toBe(false);
    expect(stub.calls).toHaveLength(1);
  });

  it("re-fetches once the 30-day TTL has expired", async () => {
    const THIRTY_ONE_DAYS = 31 * 24 * 60 * 60 * 1000;
    state.rows = [pageRow({ fetchedAt: new Date(Date.now() - THIRTY_ONE_DAYS) })];
    const result = await fetchPage(URL_UNDER_TEST);
    expect(result.fromCache).toBe(false);
    expect(stub.calls).toHaveLength(1);
  });

  it("returns a cached failure without re-fetching when text is null", async () => {
    state.rows = [pageRow({ textContent: null, statusCode: 404 })];
    const result = await fetchPage(URL_UNDER_TEST);
    expect(result.fromCache).toBe(true);
    expect(result.page).toBeNull();
    expect(result.failure).toBe("error");
    expect(stub.calls).toHaveLength(0);
  });

  it("has no cache row at all — plain miss", async () => {
    state.rows = [];
    const result = await fetchPage(URL_UNDER_TEST);
    expect(result.fromCache).toBe(false);
    expect(result.page?.title).toBe("Motorsports");
  });
});
