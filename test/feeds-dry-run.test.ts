/** discoverFromFeeds({ dryRun: true }) writes NOTHING.
 *
 * The trap this guards: `enqueueCrawls` defaults to false and reads like a
 * safety switch, but it gates ONLY the crawl enqueue. A default-options
 * call still upserts `evaluated_sources` on every branch and still INSERTs
 * new `schools` rows — so "let me just run it to see what it would do"
 * mutated live data. `dryRun` is the option that actually means inert.
 *
 * These tests assert the negative directly: every write seam is a spy, and
 * a dry run must leave all of them untouched while still returning a
 * populated preview of what it withheld.
 *
 * Nothing here touches the network or a database — fetch is stubbed, the
 * readers' `.data/feeds` cache is redirected into memory, and the db client
 * is a recording double. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeFetchStub, type StubHandler, type StubResponse } from "./helpers/http";

const mem = vi.hoisted(() => ({ files: new Map<string, string>() }));

/** Every write seam feeds.ts can reach, as spies. A dry run must leave the
 * whole set at zero calls. */
const spies = vi.hoisted(() => ({
  recordVerdict: vi.fn(async () => {}),
  rejectPermanently: vi.fn(async () => {}),
  enqueueJob: vi.fn(async () => {}),
  insert: vi.fn(),
  returning: vi.fn(),
  /** Rows the dedupe SELECT reports back; empty = every school is new. */
  existingRows: [] as { id: string }[],
}));

vi.mock("node:fs", async (importOriginal) => {
  const { scopedFsMock } = await import("./helpers/memfs");
  return scopedFsMock(await importOriginal<typeof import("node:fs")>(), mem.files, ".data");
});

vi.mock("@/db/client", () => ({
  db: {
    // Reads stay live under dryRun — only writes are withheld.
    select: () => ({ from: () => ({ where: async () => spies.existingRows }) }),
    insert: (...args: unknown[]) => {
      spies.insert(...args);
      return {
        values: () => ({
          returning: async () => {
            spies.returning();
            return [{ id: `inserted-${spies.returning.mock.calls.length}` }];
          },
        }),
      };
    },
  },
  sql: {},
}));

vi.mock("@/worker/queue", () => ({ enqueueJob: spies.enqueueJob }));
vi.mock("@/crawler/rate-limit", () => ({ acquireDomainSlot: vi.fn(async () => {}) }));

vi.mock("@/discovery/nces", async (importOriginal) => {
  const { IPEDS_FIXTURE } = await import("./helpers/ipeds");
  return {
    ...(await importOriginal<typeof import("@/discovery/nces")>()),
    loadIpedsRows: async () => IPEDS_FIXTURE,
  };
});

/** Name resolution and recheck arithmetic stay real — only the two
 * functions that actually write are swapped for spies. `shouldEvaluate` is
 * forced true so every school reaches a verdict branch; otherwise an empty
 * registry double would be indistinguishable from a dry run that simply
 * skipped everything. */
vi.mock("@/discovery/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/discovery/registry")>();
  return {
    ...actual,
    shouldEvaluate: async () => true,
    recordVerdict: spies.recordVerdict,
    rejectPermanently: spies.rejectPermanently,
  };
});

import { discoverFromFeeds } from "@/discovery/feeds";

const fixture = (name: string) =>
  readFileSync(path.join(import.meta.dirname, "fixtures", name), "utf8");

const ENASCAR_CSV = fixture("enascar-sheet.csv");
const CIL_VALID = fixture("cil-valid.json");
const NACE_FIXTURE = fixture("nace-records.json");
const CRS_WP = fixture("crs-wordpress.json");
const CRS_SUBSTACK = fixture("crs-substack.xml");

interface Routes {
  enascar?: StubResponse;
  cil?: StubResponse;
  nace?: StubResponse;
  crsWp?: StubResponse;
  crsSubstack?: StubResponse;
}

function route(routes: Routes): StubHandler {
  return (url) => {
    if (url.includes("docs.google.com")) return routes.enascar;
    if (url.includes("buildship.run")) return routes.cil;
    if (url.includes("nacesports.org")) return routes.nace;
    if (url.includes("drivecrs.com/wp-json")) return routes.crsWp;
    if (url.includes("drivecrs.substack.com")) return routes.crsSubstack;
    return undefined;
  };
}

/** A NACE page seeded with names the IPEDS fixture can actually resolve,
 * so the run reaches the qualified/insert branch rather than rejecting
 * everything for want of a directory row. */
function naceBody(names: string[]): string {
  const base = JSON.parse(NACE_FIXTURE) as { items: unknown[]; total: number };
  const items = names.map((name, i) => ({
    id: `rec${i}`,
    fields: {
      "Institution Name": name,
      "State/Province": { id: "selx", label: "OH" },
      "Game(s)": [{ id: "g1", label: "iRacing" }],
    },
  }));
  return JSON.stringify({ ...base, items, total: items.length });
}

/** Resolvable against IPEDS_FIXTURE: one plain match, one alias-only match,
 * and one excluded institution type (the rejectPermanently branch). */
const RESOLVABLE = [
  "University of Northwestern Ohio",
  "Ohio State",
  "Empire Beauty School-Cincinnati",
];

function serveAll(overrides: Routes = {}): void {
  vi.stubGlobal(
    "fetch",
    makeFetchStub(
      route({
        enascar: { body: ENASCAR_CSV },
        cil: { body: CIL_VALID },
        nace: { body: naceBody(RESOLVABLE) },
        crsWp: { body: CRS_WP, headers: { "x-wp-total": "5" } },
        crsSubstack: { body: CRS_SUBSTACK },
        ...overrides,
      }),
    ).fetch,
  );
}

/** Zero calls across every write seam. */
function expectNoWrites(): void {
  expect(spies.recordVerdict).not.toHaveBeenCalled();
  expect(spies.rejectPermanently).not.toHaveBeenCalled();
  expect(spies.insert).not.toHaveBeenCalled();
  expect(spies.returning).not.toHaveBeenCalled();
  expect(spies.enqueueJob).not.toHaveBeenCalled();
}

beforeEach(() => {
  mem.files.clear();
  spies.existingRows = [];
  vi.clearAllMocks();
  serveAll();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("discoverFromFeeds dry run", () => {
  it("performs zero writes — no verdicts, no school inserts, no enqueues", async () => {
    const result = await discoverFromFeeds("t1", { dryRun: true });

    expectNoWrites();
    // And it genuinely did the work, rather than bailing out early.
    expect(result.evaluated).toBeGreaterThan(0);
    expect(result.sweep.schools.length).toBeGreaterThan(0);
  });

  it("still writes nothing when enqueueCrawls is also on", async () => {
    await discoverFromFeeds("t1", { dryRun: true, enqueueCrawls: true });
    expectNoWrites();
  });

  it("returns a preview of every withheld write, consistent with the counters", async () => {
    const result = await discoverFromFeeds("t1", { dryRun: true });
    const preview = result.preview!;

    expect(preview).not.toBeNull();
    // One verdict per institution actually judged this run.
    expect(preview.verdictsToRecord).toHaveLength(result.evaluated);
    // One pending row per school that would have been inserted.
    expect(preview.schoolsToInsert).toHaveLength(result.inserted);
    expect(result.inserted).toBeGreaterThan(0);
    // Nothing was inserted, so there are no IDs to report.
    expect(result.insertedSchoolIds).toEqual([]);

    // The preview is concrete enough to act on, not just counts.
    const row = preview.schoolsToInsert[0];
    expect(row.ncesId).toBeTruthy();
    expect(row.name).toBeTruthy();
    expect(row.websiteUrl).toMatch(/^https?:\/\//);

    const verdict = preview.verdictsToRecord[0];
    expect(verdict.name).toBeTruthy();
    expect(verdict.reason).toBeTruthy();
    expect(["qualified", "rejected", "unreachable", "pending"]).toContain(verdict.verdict);
  });

  it("previews the permanent rejection of an excluded institution type", async () => {
    const result = await discoverFromFeeds("t1", { dryRun: true });

    const excluded = result.preview!.verdictsToRecord.find((v) =>
      v.reason.includes("excluded institution type"),
    );
    expect(excluded).toBeDefined();
    expect(excluded!.verdict).toBe("rejected");
    // No recheck date — rejectPermanently's defining property.
    expect(excluded!.permanent).toBe(true);
    expect(spies.rejectPermanently).not.toHaveBeenCalled();
  });

  it("mirrors the enqueueCrawls gate: crawls are previewed only when it is on", async () => {
    const off = await discoverFromFeeds("t1", { dryRun: true });
    expect(off.preview!.crawlsToEnqueue).toEqual([]);
    expect(off.preview!.schoolsToInsert.length).toBeGreaterThan(0);

    const on = await discoverFromFeeds("t1", { dryRun: true, enqueueCrawls: true });
    expect(on.preview!.crawlsToEnqueue).toHaveLength(on.preview!.schoolsToInsert.length);
    expect(on.preview!.crawlsToEnqueue[0].ncesId).toBeTruthy();
  });
});

/** The other half of the contract: dryRun defaults to OFF, so every
 * existing caller — the daily job above all — keeps writing exactly as it
 * did before. A dryRun that silently became the default would be a far
 * worse bug than the one it fixes. */
describe("discoverFromFeeds wet run (default)", () => {
  it("writes verdicts and inserts schools when dryRun is omitted", async () => {
    const result = await discoverFromFeeds("t1", {});

    expect(spies.recordVerdict).toHaveBeenCalled();
    expect(spies.insert).toHaveBeenCalled();
    expect(result.inserted).toBeGreaterThan(0);
    expect(result.insertedSchoolIds).toHaveLength(result.inserted);
    // No preview on a wet run — the writes really happened.
    expect(result.preview).toBeNull();
  });

  it("enqueueCrawls:false still writes — it gates only the crawl enqueue", async () => {
    const result = await discoverFromFeeds("t1", { enqueueCrawls: false });

    expect(spies.insert).toHaveBeenCalled();
    expect(spies.recordVerdict).toHaveBeenCalled();
    expect(result.inserted).toBeGreaterThan(0);
    // The one thing it does suppress.
    expect(spies.enqueueJob).not.toHaveBeenCalled();
  });

  it("enqueueCrawls:true enqueues one crawl per inserted school", async () => {
    const result = await discoverFromFeeds("t1", { enqueueCrawls: true });

    expect(spies.enqueueJob).toHaveBeenCalledTimes(result.inserted);
    expect(spies.enqueueJob).toHaveBeenCalledWith(
      "t1",
      "crawl_site",
      { schoolId: expect.any(String) },
      { dedupeKey: expect.stringMatching(/^crawl_site:/) },
    );
  });
});
