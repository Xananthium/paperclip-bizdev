/** readAllFeeds() fault isolation.
 *
 * A sweep is a union across five unowned third-party hosts. Readers are
 * contracted to grade their own failures rather than throw, but the sweep
 * cannot assume they always will: it used to run them sequentially with no
 * try/catch, so one reader throwing discarded every other league's rows —
 * rows that had already been fetched, parsed and deduped successfully.
 *
 * So: an unexpected throw costs us THAT SOURCE, loudly, and nothing else.
 * `broken` (never quietly swallowed) with the thrown message carried into
 * the health message (so the defect stays diagnosable).
 *
 * Nothing here touches the network — global fetch is stubbed and the
 * readers' `.data/feeds` cache is redirected into memory. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeFetchStub, type StubHandler, type StubResponse } from "./helpers/http";

const mem = vi.hoisted(() => ({ files: new Map<string, string>() }));

/** The name that detonates the injected reader fault, and the message it
 * throws. Both must survive into the sweep's report. */
const POISON_NAME = "Detonating College";
const POISON_MESSAGE = "injected reader fault";

vi.mock("node:fs", async (importOriginal) => {
  const { scopedFsMock } = await import("./helpers/memfs");
  return scopedFsMock(await importOriginal<typeof import("node:fs")>(), mem.files, ".data");
});
vi.mock("@/db/client", () => ({ db: {}, sql: {} }));
vi.mock("@/worker/queue", () => ({ enqueueJob: vi.fn() }));
vi.mock("@/crawler/rate-limit", () => ({ acquireDomainSlot: vi.fn(async () => {}) }));
vi.mock("@/discovery/nces", async (importOriginal) => {
  const { IPEDS_FIXTURE } = await import("./helpers/ipeds");
  return {
    ...(await importOriginal<typeof import("@/discovery/nces")>()),
    loadIpedsRows: async () => IPEDS_FIXTURE,
  };
});

/** The fault injector. Readers do not expose a seam for "throw here", and
 * inventing one in production code to satisfy a test would be worse than
 * the test being a little indirect. Every roster reader normalizes each
 * name it parses, so making that throw for one sentinel name reproduces
 * "a reader threw mid-parse" faithfully, without changing behaviour for
 * any other input. */
vi.mock("@/discovery/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/discovery/registry")>();
  return {
    ...actual,
    normalizeInstitutionName: (name: string) => {
      if (name === POISON_NAME) throw new TypeError(POISON_MESSAGE);
      return actual.normalizeInstitutionName(name);
    },
  };
});

import { readAllFeeds, type FeedResult } from "@/discovery/feeds";

const fixture = (name: string) =>
  readFileSync(path.join(import.meta.dirname, "fixtures", name), "utf8");

const ENASCAR_CSV = fixture("enascar-sheet.csv");
const CIL_VALID = fixture("cil-valid.json");
const NACE_FIXTURE = fixture("nace-records.json");
const CRS_WP = fixture("crs-wordpress.json");
const CRS_SUBSTACK = fixture("crs-substack.xml");

function padEnascar(csv: string, distinctSchools: number): string {
  const rows = Array.from(
    { length: distinctSchools },
    (_, i) => `2025-09-01,Padding College ${i},Driver ${i},Team ${i},,`,
  );
  return `${csv.trimEnd()}\n${rows.join("\n")}\n`;
}

/** A well-formed NACE page, optionally carrying the poison record. */
function naceBody(itemCount: number, poisoned = false): string {
  const base = JSON.parse(NACE_FIXTURE) as { items: unknown[]; total: number };
  const items = [...base.items];
  if (poisoned) {
    items.push({
      id: "recpoison",
      fields: {
        "Institution Name": POISON_NAME,
        "State/Province": { id: "selx", label: "OH" },
        "Game(s)": [{ id: "g1", label: "iRacing" }],
      },
    });
  }
  for (let i = items.length; i < itemCount; i++) {
    items.push({
      id: `recpad${i}`,
      fields: {
        "Institution Name": `Padding College ${i}`,
        "State/Province": { id: "selx", label: "OH" },
        "Game(s)": [{ id: "g9", label: "Overwatch 2" }],
      },
    });
  }
  return JSON.stringify({ ...base, items: items.slice(0, itemCount) });
}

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

/** Every host healthy. Individual tests poison exactly one. */
function serveAll(overrides: Routes = {}): void {
  vi.stubGlobal(
    "fetch",
    makeFetchStub(
      route({
        enascar: { body: padEnascar(ENASCAR_CSV, 80) },
        cil: { body: CIL_VALID },
        nace: { body: naceBody(100) },
        crsWp: { body: CRS_WP, headers: { "x-wp-total": "5" } },
        crsSubstack: { body: CRS_SUBSTACK },
        ...overrides,
      }),
    ).fetch,
  );
}

beforeEach(() => {
  mem.files.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const find = (results: FeedResult[], source: string): FeedResult =>
  results.find((r) => r.source === source)!;

describe("readAllFeeds fault isolation", () => {
  it("reads every source when they are all healthy", async () => {
    serveAll();
    const sweep = await readAllFeeds();
    // eNASCAR, four CIL leagues, NACE, CRS Substack, CRS WordPress.
    expect(sweep.results).toHaveLength(8);
    expect(find(sweep.results, "enascar").schools.length).toBeGreaterThan(0);
    expect(sweep.schools.length).toBeGreaterThan(0);
  });

  it("a throwing reader costs that source only — the rest of the sweep survives", async () => {
    serveAll({ nace: { body: naceBody(100, true) } });
    const sweep = await readAllFeeds();

    const nace = find(sweep.results, "nace");
    expect(nace.health).toBe("broken");
    expect(nace.schools).toHaveLength(0);

    // Every other source still reported, and its rows are still here.
    expect(sweep.results).toHaveLength(8);
    const enascar = find(sweep.results, "enascar");
    expect(enascar.health).toBe("ok");
    expect(enascar.schools.length).toBeGreaterThan(0);
    expect(find(sweep.results, "cil:College Cup").schools.length).toBeGreaterThan(0);
    expect(find(sweep.results, "crs:wordpress").schools.length).toBeGreaterThan(0);
    // The union is the thing that used to be lost wholesale.
    expect(sweep.schools.length).toBeGreaterThan(0);
  });

  it("carries the thrown message into the source's health message", async () => {
    serveAll({ nace: { body: naceBody(100, true) } });
    const sweep = await readAllFeeds();
    const nace = find(sweep.results, "nace");
    expect(nace.message).toContain(POISON_MESSAGE);
    // Named as a reader defect, so it cannot be misread as an upstream outage.
    expect(nace.message).toMatch(/bug in the reader/);
  });

  it("stays loudly broken — a swallowed throw must not read as a clean sweep", async () => {
    serveAll({ nace: { body: naceBody(100, true) } });
    const sweep = await readAllFeeds();
    expect(sweep.health).toBe("broken");
    expect(sweep.problems.some((p) => p.startsWith("[broken] nace:"))).toBe(true);
  });

  it("isolates a throwing CIL league from the other three", async () => {
    const poisoned = JSON.stringify({
      Standings: { TeamStandings: [{ Results: [{ Team: { Name: POISON_NAME } }] }] },
    });
    // Only the first league's URL gets the poisoned body; the rest are valid.
    let seen = 0;
    vi.stubGlobal(
      "fetch",
      makeFetchStub((url) => {
        if (url.includes("buildship.run")) {
          return { body: seen++ === 0 ? poisoned : CIL_VALID };
        }
        return route({
          enascar: { body: padEnascar(ENASCAR_CSV, 80) },
          nace: { body: naceBody(100) },
          crsWp: { body: CRS_WP, headers: { "x-wp-total": "5" } },
          crsSubstack: { body: CRS_SUBSTACK },
        })(url);
      }).fetch,
    );

    const sweep = await readAllFeeds();
    expect(find(sweep.results, "cil:College Cup").health).toBe("broken");
    expect(find(sweep.results, "cil:Formula College").schools.length).toBeGreaterThan(0);
    expect(find(sweep.results, "cil:Sportscar").schools.length).toBeGreaterThan(0);
    expect(find(sweep.results, "nace").schools.length).toBeGreaterThan(0);
  });
});
