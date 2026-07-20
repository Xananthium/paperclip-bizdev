/** (b) the ok-with-zero invariant, (c) CIL's three outcomes, (d) NACE.
 *
 * The engine's cardinal rule, restated as an executable check: a run that
 * finds nothing because a parser broke MUST be distinguishable from a run
 * that genuinely found nothing. So no reader may return health `ok` with
 * zero schools — zero is either an explicitly declared `empty-expected`
 * (only CIL Short Track) or it is `broken`.
 *
 * Nothing here touches the network. Global fetch is stubbed per-test and
 * the readers' `.data/feeds` cache is redirected into memory, so the
 * cache-fallback path can be exercised on purpose instead of by accident. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeFetchStub, type StubHandler, type StubResponse } from "./helpers/http";

const mem = vi.hoisted(() => ({ files: new Map<string, string>() }));

vi.mock("node:fs", async (importOriginal) => {
  // Imported inside the factory: vi.mock is hoisted above the file's own
  // imports, so a top-level binding would not exist yet.
  const { scopedFsMock } = await import("./helpers/memfs");
  return scopedFsMock(await importOriginal<typeof import("node:fs")>(), mem.files, ".data");
});
vi.mock("@/db/client", () => ({ db: {}, sql: {} }));
vi.mock("@/worker/queue", () => ({ enqueueJob: vi.fn() }));
// The real gate sleeps FEED_DELAY_MS (2s) between same-host fetches.
vi.mock("@/crawler/rate-limit", () => ({ acquireDomainSlot: vi.fn(async () => {}) }));
vi.mock("@/discovery/nces", async (importOriginal) => {
  const { IPEDS_FIXTURE } = await import("./helpers/ipeds");
  return {
    ...(await importOriginal<typeof import("@/discovery/nces")>()),
    loadIpedsRows: async () => IPEDS_FIXTURE,
  };
});

import {
  CIL_LEAGUES,
  readCilLeague,
  readCrsWordpress,
  readEnascar,
  readNace,
  type FeedResult,
  type CilLeague,
} from "@/discovery/feeds";

const fixture = (name: string) =>
  readFileSync(path.join(import.meta.dirname, "fixtures", name), "utf8");

const ENASCAR_CSV = fixture("enascar-sheet.csv");
const CIL_VALID = fixture("cil-valid.json");
const CIL_NULL = fixture("cil-null-standings.json");
const CIL_LEAKED = fixture("cil-leaked-error.json");
const CIL_MOVED = fixture("cil-moved-path.json");
const NACE_FIXTURE = fixture("nace-records.json");
const CRS_WP = fixture("crs-wordpress.json");

const COLLEGE_CUP = CIL_LEAGUES.find((l) => l.label === "College Cup")!;
const SHORT_TRACK = CIL_LEAGUES.find((l) => l.label === "Short Track")!;

/** The live sheet has 167 data rows; the fixture has 11. Padding it in
 * code rather than committing 80 near-identical CSV lines keeps the
 * fixture readable while still clearing ENASCAR_MIN_SCHOOLS (80), which is
 * the only way to observe eNASCAR returning `ok` at all. */
function padEnascar(csv: string, distinctSchools: number): string {
  const rows = Array.from(
    { length: distinctSchools },
    (_, i) => `2025-09-01,Padding College ${i},Driver ${i},Team ${i},,`,
  );
  return `${csv.trimEnd()}\n${rows.join("\n")}\n`;
}

/** The live endpoint returns exactly 100 items while claiming total 183.
 * Padding records that do NOT list iRacing keeps the matched count fixed
 * at the fixture's 3, so a change in the cap logic is what moves the test. */
function naceBody(itemCount: number, overrides: Record<string, unknown> = {}): string {
  const base = JSON.parse(NACE_FIXTURE) as {
    items: unknown[];
    total: number;
    complete: boolean;
  };
  const items = [...base.items];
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
  return JSON.stringify({ ...base, items: items.slice(0, itemCount), ...overrides });
}

/* ------------------------------------------------------------------ *
 * Routing
 * ------------------------------------------------------------------ */

interface Routes {
  enascar?: StubResponse;
  cil?: StubResponse;
  nace?: StubResponse;
  crsWp?: StubResponse;
}

let stub = makeFetchStub(() => undefined);

function route(routes: Routes): StubHandler {
  return (url) => {
    if (url.includes("docs.google.com")) return routes.enascar;
    if (url.includes("buildship.run")) return routes.cil;
    if (url.includes("nacesports.org")) return routes.nace;
    if (url.includes("drivecrs.com/wp-json")) return routes.crsWp;
    return undefined;
  };
}

function serve(routes: Routes): void {
  stub = makeFetchStub(route(routes));
  vi.stubGlobal("fetch", stub.fetch);
}

beforeEach(() => {
  mem.files.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------------ *
 * (b) The invariant
 * ------------------------------------------------------------------ */

/** Sources permitted to report a legitimate zero. Exactly one, by name. */
const EMPTY_EXPECTED_SOURCES = new Set(["cil:Short Track"]);

function expectInvariant(result: FeedResult): void {
  if (result.schools.length > 0) {
    expect(result.health).not.toBe("empty-expected");
    return;
  }
  // Zero schools. This is the whole safety property.
  expect(result.health).not.toBe("ok");
  expect(result.health).not.toBe("degraded");
  expect(["broken", "empty-expected"]).toContain(result.health);
  if (result.health === "empty-expected") {
    expect(EMPTY_EXPECTED_SOURCES.has(result.source)).toBe(true);
  }
  // A non-ok result must always carry an actionable message.
  expect(result.message ?? "").not.toBe("");
}

describe("the ok-with-zero invariant", () => {
  /** Every degenerate response we can think of, against every reader. */
  const BAD_BODIES: Record<string, StubResponse> = {
    "empty body": { body: "" },
    "whitespace only": { body: "   \n  " },
    "HTML error page": { body: "<html><body>502 Bad Gateway</body></html>" },
    "JSON empty object": { body: "{}" },
    "JSON empty array": { body: "[]" },
    "truncated JSON": { body: '{"Standings": {"TeamStand' },
    "HTTP 500": { body: '{"error":"boom"}', status: 500 },
    "HTTP 404": { body: "not found", status: 404 },
  };

  const READERS: { name: string; run: () => Promise<FeedResult>; key: keyof Routes }[] = [
    { name: "eNASCAR", run: readEnascar, key: "enascar" },
    { name: "CIL College Cup", run: () => readCilLeague(COLLEGE_CUP), key: "cil" },
    { name: "CIL Short Track", run: () => readCilLeague(SHORT_TRACK), key: "cil" },
    { name: "NACE", run: readNace, key: "nace" },
    { name: "CRS WordPress", run: readCrsWordpress, key: "crsWp" },
  ];

  for (const reader of READERS) {
    for (const [label, response] of Object.entries(BAD_BODIES)) {
      it(`${reader.name} never reports ok on ${label}`, async () => {
        serve({ [reader.key]: response });
        const result = await reader.run();
        expect(result.schools).toHaveLength(0);
        expect(result.health).toBe("broken");
        expectInvariant(result);
      });
    }
  }

  /** A body of the four bytes `null` is valid JSON that parses to `null`.
   * Both JSON readers used to dereference it (`payload.error`,
   * `payload.items`) and throw a TypeError; a shape the module explicitly
   * set out to grade landed as a crash instead of a verdict. They now
   * check the parsed value before touching it, matching the posture the
   * two string readers already had. */
  it("CIL grades a bare JSON null broken instead of throwing", async () => {
    serve({ cil: { body: "null" } });
    const result = await readCilLeague(COLLEGE_CUP);
    expect(result.health).toBe("broken");
    expect(result.message).toMatch(/parsed to null/);
    expectInvariant(result);
  });

  it("NACE grades a bare JSON null broken instead of throwing", async () => {
    serve({ nace: { body: "null" } });
    const result = await readNace();
    expect(result.health).toBe("broken");
    expect(result.message).toMatch(/parsed to null/);
    expectInvariant(result);
  });

  it("the two string-parsing readers handle a bare JSON null correctly", async () => {
    serve({ enascar: { body: "null" }, crsWp: { body: "null" } });
    expectInvariant(await readEnascar());
    mem.files.clear();
    serve({ enascar: { body: "null" }, crsWp: { body: "null" } });
    expectInvariant(await readCrsWordpress());
  });

  it("holds for every reader on its happy path too", async () => {
    serve({
      enascar: { body: padEnascar(ENASCAR_CSV, 80) },
      cil: { body: CIL_VALID },
      nace: { body: naceBody(100) },
      crsWp: { body: CRS_WP, headers: { "x-wp-total": "5" } },
    });
    for (const reader of [
      readEnascar,
      () => readCilLeague(COLLEGE_CUP),
      readNace,
      readCrsWordpress,
    ]) {
      expectInvariant(await reader());
    }
  });
});

/* ------------------------------------------------------------------ *
 * (a, cont.) eNASCAR
 * ------------------------------------------------------------------ */

describe("readEnascar", () => {
  it("dedupes drivers down to distinct schools", async () => {
    serve({ enascar: { body: ENASCAR_CSV } });
    const result = await readEnascar();
    // The sheet lists DRIVERS; two Purdue rows are one school, and
    // "marian university" is the same school as "Marian University".
    expect(result.schools.map((s) => s.name)).toEqual([
      "Purdue University",
      "Ohio State University",
      "University of Cincinnati",
      "Texas A&M University",
      "Queen City\nCrown College",
      "Marian University",
      "University of Northwestern Ohio",
      "Bitcoin Racing USA",
    ]);
    // rowsSeen counts entries BEFORE dedupe; the gap is the duplicate rate.
    expect(result.rowsSeen).toBe(10);
    expect(result.rowsSeen).toBeGreaterThan(result.schools.length);
  });

  it("is degraded, not ok, below the expected school floor", async () => {
    serve({ enascar: { body: ENASCAR_CSV } });
    const result = await readEnascar();
    expect(result.health).toBe("degraded");
    expect(result.message).toMatch(/below the expected floor/);
  });

  it("is ok once the roster clears the floor", async () => {
    serve({ enascar: { body: padEnascar(ENASCAR_CSV, 80) } });
    const result = await readEnascar();
    expect(result.health).toBe("ok");
    expect(result.message).toBeUndefined();
  });

  it("breaks loudly when the school column is renamed", async () => {
    // A renamed column must never read as an empty league.
    serve({ enascar: { body: "Timestamp,Institution,Driver\n2025-01-01,Purdue,Ethan\n" } });
    const result = await readEnascar();
    expect(result.health).toBe("broken");
    expect(result.message).toMatch(/no school column/);
    expect(result.message).toMatch(/restructured/);
  });

  it("accepts the alternate 'School' header the other tabs use", async () => {
    serve({ enascar: { body: "Timestamp,School,Driver\n2025-01-01,Purdue University,Ethan\n" } });
    const result = await readEnascar();
    expect(result.schools).toHaveLength(1);
  });

  it("breaks when the column exists but every cell is blank", async () => {
    serve({ enascar: { body: "Timestamp,School,Driver\n2025-01-01,,Ethan\n2025-01-02,,Mia\n" } });
    const result = await readEnascar();
    expect(result.health).toBe("broken");
    expect(result.message).toMatch(/every cell was blank/);
  });

  it("falls back to the cached body and says so", async () => {
    serve({ enascar: { body: padEnascar(ENASCAR_CSV, 80) } });
    expect((await readEnascar()).fromCache).toBe(false);

    serve({ enascar: { body: "down", status: 503 } });
    const result = await readEnascar();
    expect(result.fromCache).toBe(true);
    // Cached data is usable but is never presented as a clean run.
    expect(result.health).toBe("degraded");
    expect(result.message).toMatch(/served from cache/);
  });
});

/* ------------------------------------------------------------------ *
 * (c) CIL's three outcomes
 * ------------------------------------------------------------------ */

describe("readCilLeague", () => {
  it("parses a valid standings payload", async () => {
    serve({ cil: { body: CIL_VALID } });
    const result = await readCilLeague(COLLEGE_CUP);
    expect(result.health).toBe("ok");
    expect(result.schools.length).toBe(22);
    expect(result.schools[0].name).toBe("Purdue University");
    // Blank and missing Team.Name entries are skipped, not counted.
    expect(result.schools.some((s) => s.name.trim() === "")).toBe(false);
  });

  it("treats Short Track's null standings as legitimately empty", async () => {
    serve({ cil: { body: CIL_NULL } });
    const result = await readCilLeague(SHORT_TRACK);
    expect(result.health).toBe("empty-expected");
    expect(result.schools).toHaveLength(0);
    expect(result.message).toMatch(/expected/);
  });

  it("treats the SAME null standings as broken for a league that should have teams", async () => {
    // Identical bytes, identical status. Only the declared expectation
    // differs — which is exactly the point: `empty-expected` is a property
    // of the league, declared in code, not something inferred at runtime.
    serve({ cil: { body: CIL_NULL } });
    const result = await readCilLeague(COLLEGE_CUP);
    expect(result.health).toBe("broken");
    expect(result.message).toMatch(/null standings/);
    expect(result.message).toMatch(/41 teams/);
  });

  it("is broken on the leaked internal error, whatever the status code", async () => {
    // The proxy has no error contract: it has been seen returning its
    // internal handler error under BOTH 500 and 200. Shape is the verdict.
    for (const status of [500, 200]) {
      mem.files.clear();
      serve({ cil: { body: CIL_LEAKED, status } });
      const result = await readCilLeague(COLLEGE_CUP);
      expect(result.health).toBe("broken");
      expect(result.schools).toHaveLength(0);
      expectInvariant(result);
    }
  });

  it("never lets a 200 with an error body look like an empty league", async () => {
    serve({ cil: { body: CIL_LEAKED, status: 200 } });
    const result = await readCilLeague(COLLEGE_CUP);
    expect(result.message).toMatch(/internal error shape/);
    // Even for the league that IS allowed to be empty.
    serve({ cil: { body: CIL_LEAKED, status: 200 } });
    expect((await readCilLeague(SHORT_TRACK)).health).toBe("broken");
  });

  it("is broken when the Team.Name path moves", async () => {
    // Well-formed JSON, HTTP 200, standings present, TeamStandings an
    // array — and zero names, because Results[].Team became Results[].Squad.
    serve({ cil: { body: CIL_MOVED } });
    const result = await readCilLeague(COLLEGE_CUP);
    expect(result.health).toBe("broken");
    expect(result.message).toMatch(/Standings\.TeamStandings\[\]\.Results\[\]\.Team\.Name path changed/);
    expectInvariant(result);
  });

  it("is broken when TeamStandings stops being an array", async () => {
    serve({ cil: { body: '{"Standings":{"TeamStandings":{"Results":[]}}}' } });
    const result = await readCilLeague(COLLEGE_CUP);
    expect(result.health).toBe("broken");
    expect(result.message).toMatch(/not an array/);
  });

  it("is degraded when a roster collapses by more than half", async () => {
    const thin = JSON.stringify({
      Standings: {
        TeamStandings: [
          { Results: [{ Team: { Name: "Purdue University" } }, { Team: { Name: "Marian University" } }] },
        ],
      },
    });
    serve({ cil: { body: thin } });
    const result = await readCilLeague(COLLEGE_CUP);
    expect(result.health).toBe("degraded");
    expect(result.message).toMatch(/less than half/);
  });
});

/* ------------------------------------------------------------------ *
 * (d) NACE
 * ------------------------------------------------------------------ */

describe("readNace", () => {
  it("reports degraded, never ok, at the real 100-of-183 shape", async () => {
    serve({ nace: { body: naceBody(100) } });
    const result = await readNace();
    expect(result.health).toBe("degraded");
    expect(result.health).not.toBe("ok");
    expect(result.reportedTotal).toBe(183);
    expect(result.message).toMatch(/KNOWN-INCOMPLETE/);
    expect(result.message).toMatch(/FLOOR, not a total/);
  });

  it("ignores the payload's `complete` flag entirely", async () => {
    // The endpoint says complete: true while withholding 83 records. If the
    // reader ever started trusting it, flipping the flag would change the
    // verdict. It must not.
    const withTrue = await (async () => {
      serve({ nace: { body: naceBody(100, { complete: true }) } });
      return readNace();
    })();
    mem.files.clear();
    const withFalse = await (async () => {
      serve({ nace: { body: naceBody(100, { complete: false }) } });
      return readNace();
    })();
    mem.files.clear();
    const without = await (async () => {
      serve({ nace: { body: naceBody(100, { complete: undefined }) } });
      return readNace();
    })();

    expect(withTrue.health).toBe("degraded");
    expect(withFalse.health).toBe("degraded");
    expect(without.health).toBe("degraded");
    expect(withTrue.message).toBe(withFalse.message);
    expect(withTrue.message).toBe(without.message);
  });

  it("matches only institutions that list iRacing", async () => {
    serve({ nace: { body: naceBody(100) } });
    const result = await readNace();
    expect(result.schools.map((s) => s.name)).toEqual([
      "Purdue University",
      "Ohio State University",
      "University of Cincinnati",
    ]);
    // Marian (Overwatch only) and Georgia Tech (null Game(s)) are excluded.
    expect(result.schools.some((s) => s.name.includes("Marian"))).toBe(false);
  });

  it("upper-cases the state whichever shape the field arrives in", async () => {
    serve({ nace: { body: naceBody(100) } });
    const result = await readNace();
    // { label: "oh" } and the bare string "OH" must both land as "OH".
    expect(result.schools.map((s) => s.state)).toEqual(["IN", "OH", "OH"]);
  });

  it("is broken, not empty, when the Game(s) labels change", async () => {
    const renamed = naceBody(100).replace(/iRacing/g, "iRacing Sim Platform v2");
    serve({ nace: { body: renamed } });
    const result = await readNace();
    // That rename still matches /iracing/i, so this asserts the reverse:
    // a label that no longer contains "iracing" is what breaks it.
    expect(result.schools.length).toBeGreaterThan(0);

    mem.files.clear();
    serve({ nace: { body: naceBody(100).replace(/iRacing/g, "SimRace") } });
    const gone = await readNace();
    expect(gone.health).toBe("broken");
    expect(gone.message).toMatch(/"Game\(s\)" field or its labels likely changed/);
    expectInvariant(gone);
  });

  it("is broken when the Institution Name field is renamed", async () => {
    serve({ nace: { body: naceBody(100).replace(/"Institution Name"/g, '"Institution"') } });
    const result = await readNace();
    expect(result.health).toBe("broken");
    expect(result.message).toMatch(/schema changed/);
  });

  it("is broken when items stops being an array", async () => {
    serve({ nace: { body: '{"items":{"0":{}},"total":183,"complete":true}' } });
    const result = await readNace();
    expect(result.health).toBe("broken");
    expect(result.message).toMatch(/no items array/);
  });

  /** `capped` used to require items.length >= NACE_CAP (100), so a page
   * returning FEWER than 100 records while still reporting a larger total
   * was graded `ok` despite being knowingly short — the "NACE is never ok"
   * property failed precisely when the cap moved, which is exactly when the
   * warning is needed. The test is now "does the source report more records
   * than it gave us", independent of where the cap sits. */
  it("is degraded on a short page that still reports a larger total", async () => {
    serve({ nace: { body: naceBody(5) } });
    const result = await readNace();
    expect(result.health).toBe("degraded");
    expect(result.reportedTotal).toBe(183);
    expect(result.reportedTotal!).toBeGreaterThan(result.schools.length);
    expect(result.message).toMatch(/KNOWN-INCOMPLETE/);
    // The message states actual-vs-reported, not just "incomplete".
    expect(result.message).toMatch(/5 of 183 records reachable/);
    expect(result.message).toMatch(/FLOOR, not a total/);
  });

  /** The completeness test used to be `(total ?? 0) > items.length`, which
   * is false when `total` is absent — so a page with iRacing matches and no
   * total graded `ok`. That made the "NACE is never ok" property depend on
   * a third party continuing to send a field we do not control. A total we
   * cannot read is not a total, and unverified is not verified-complete. */
  it("is degraded, not ok, when the endpoint omits `total` entirely", async () => {
    serve({ nace: { body: naceBody(100, { total: undefined }) } });
    const result = await readNace();
    expect(result.health).toBe("degraded");
    expect(result.health).not.toBe("ok");
    expect(result.reportedTotal).toBeUndefined();
    expect(result.message).toMatch(/UNVERIFIABLE/);
    expect(result.message).toMatch(/no `total` field/);
    expect(result.message).toMatch(/FLOOR, not a total/);
    // It must NOT claim a shortfall it cannot actually quantify.
    expect(result.message).not.toMatch(/KNOWN-INCOMPLETE/);
    expect(result.message).not.toMatch(/records were never seen/);
    expectInvariant(result);
  });

  // NaN is deliberately not exercised here: JSON.stringify turns it into
  // `null`, so a "NaN" case would silently be testing the null case. The
  // Number.isFinite guard in the reader covers it regardless.
  for (const [label, total] of [
    ["a string", "183"],
    ["null", null],
    ["a nested object", { count: 183 }],
  ] as const) {
    it(`is degraded, not ok, when \`total\` arrives as ${label}`, async () => {
      serve({ nace: { body: naceBody(100, { total }) } });
      const result = await readNace();
      expect(result.health).toBe("degraded");
      expect(result.health).not.toBe("ok");
      // A non-numeric total must never be passed off as a reported number.
      expect(result.reportedTotal).toBeUndefined();
      expect(result.message).toMatch(/UNVERIFIABLE/);
      expect(result.message).toMatch(/did not report a usable total/);
      expectInvariant(result);
    });
  }

  /** total === items.length is the endpoint asserting "this page is
   * everything". The reader already refuses to consult `complete: true`
   * from this source because it ships `true` while withholding 83 records;
   * the identical claim expressed as a number earns no more trust. Grading
   * it `ok` would also mean the warning disappears the moment the cap
   * starts reporting itself as the total — precisely when it is needed. */
  it("is degraded when the endpoint reports its page IS the total", async () => {
    serve({ nace: { body: naceBody(100, { total: 100 }) } });
    const result = await readNace();
    expect(result.health).toBe("degraded");
    expect(result.health).not.toBe("ok");
    expect(result.reportedTotal).toBe(100);
    expect(result.message).toMatch(/UNCONFIRMED/);
    expect(result.message).toMatch(/reports that IS the total \(100\)/);
    expect(result.message).toMatch(/FLOOR, not a total/);
    expect(result.message).not.toMatch(/KNOWN-INCOMPLETE/);
    expectInvariant(result);
  });

  /** The property the whole reader exists to hold, stated once directly:
   * no successful parse, under any `total` the endpoint can send, is ok. */
  it("never returns ok for any shape of `total`", async () => {
    for (const total of [183, 100, 5, 0, -1, undefined, null, "183", Number.NaN, {}]) {
      mem.files.clear();
      serve({ nace: { body: naceBody(100, { total }) } });
      const result = await readNace();
      expect(result.health).not.toBe("ok");
      expect(result.message ?? "").not.toBe("");
      expectInvariant(result);
    }
  });
});

/* ------------------------------------------------------------------ *
 * CRS WordPress
 * ------------------------------------------------------------------ */

describe("readCrsWordpress", () => {
  it("decodes HTML entities in post titles", async () => {
    serve({ crsWp: { body: CRS_WP, headers: { "x-wp-total": "5" } } });
    const result = await readCrsWordpress();
    expect(result.schools.map((s) => s.name)).toContain("Texas A&M University");
  });

  it("is degraded when the header reports more posts than arrived", async () => {
    serve({ crsWp: { body: CRS_WP, headers: { "x-wp-total": "40" } } });
    const result = await readCrsWordpress();
    expect(result.health).toBe("degraded");
    expect(result.message).toMatch(/pagination is needed/);
  });

  it("marks every roster row as `competes`", async () => {
    serve({ crsWp: { body: CRS_WP, headers: { "x-wp-total": "5" } } });
    const result = await readCrsWordpress();
    expect(result.schools.every((s) => s.signal === "competes")).toBe(true);
  });

  it("is broken when the REST route returns an object instead of an array", async () => {
    serve({ crsWp: { body: '{"code":"rest_no_route","message":"No route was found"}' } });
    const result = await readCrsWordpress();
    expect(result.health).toBe("broken");
    expect(result.message).toMatch(/expected a post array/);
    expectInvariant(result);
  });
});

/* ------------------------------------------------------------------ *
 * No network, ever
 * ------------------------------------------------------------------ */

describe("test isolation", () => {
  it("only ever fetches the stubbed hosts", async () => {
    serve({
      enascar: { body: padEnascar(ENASCAR_CSV, 80) },
      cil: { body: CIL_VALID },
      nace: { body: naceBody(100) },
      crsWp: { body: CRS_WP },
    });
    await readEnascar();
    await readCilLeague(COLLEGE_CUP);
    await readNace();
    await readCrsWordpress();
    expect(stub.calls).toHaveLength(4);
    for (const url of stub.calls) {
      expect(url).toMatch(/docs\.google\.com|buildship\.run|nacesports\.org|drivecrs\.com/);
    }
  });

  it("routes each CIL league to its own cache key", async () => {
    // Two leagues sharing a cache file would let one league's outage be
    // papered over with another league's roster.
    serve({ cil: { body: CIL_VALID } });
    await readCilLeague(COLLEGE_CUP);
    const leagues: CilLeague[] = [COLLEGE_CUP, SHORT_TRACK];
    for (const league of leagues) {
      expect([...mem.files.keys()].some((f) => f.includes(league.code))).toBe(
        league === COLLEGE_CUP,
      );
    }
  });
});
