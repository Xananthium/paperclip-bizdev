/** (f) The CRS self-reported counter.
 *
 * "61 schools" is not a fact, it is a claim with a timestamp, and the
 * MOVEMENT is the signal: 61 → 74 means thirteen more schools started
 * building motorsports programs, which is worth a sales conversation on the
 * day it happens. So `counter.changed` must be true only when a PERSISTED
 * PRIOR differs from what we just read. A first sighting is a baseline, not
 * news — alerting on it would cry wolf on every fresh deploy and on every
 * run after the state file is lost. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeFetchStub } from "./helpers/http";

const mem = vi.hoisted(() => ({ files: new Map<string, string>() }));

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

import {
  CRS_COUNTER_FILE,
  extractProseCandidates,
  readCrsCounterState,
  readCrsSubstack,
} from "@/discovery/feeds";
import { normalizeInstitutionName } from "@/discovery/registry";

const RSS = readFileSync(
  path.join(import.meta.dirname, "fixtures/crs-substack.xml"),
  "utf8",
);

/** The fixture parks a placeholder where the claimed figure goes, so one
 * small XML file can stand in for successive runs of a moving number. */
const feedClaiming = (count: number) => RSS.replace(/__COUNT__/g, String(count));

function serve(body: string, status = 200): void {
  const stub = makeFetchStub((url) =>
    url.includes("drivecrs.substack.com") ? { body, status } : undefined,
  );
  vi.stubGlobal("fetch", stub.fetch);
}

/** Each run re-fetches, so clear only the RESPONSE cache between runs and
 * leave the counter state file — that persistence is the thing under test. */
function clearResponseCache(): void {
  for (const key of [...mem.files.keys()]) {
    if (key !== CRS_COUNTER_FILE) mem.files.delete(key);
  }
}

beforeEach(() => {
  mem.files.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CRS counter change detection", () => {
  it("does not report a change on first sighting", async () => {
    serve(feedClaiming(61));
    const first = await readCrsSubstack();
    expect(first.counter).toBeDefined();
    expect(first.counter!.value).toBe(61);
    expect(first.counter!.previous).toBeNull();
    // THE assertion: a baseline is not news.
    expect(first.counter!.changed).toBe(false);
  });

  it("persists the baseline so the next run has a prior", async () => {
    serve(feedClaiming(61));
    await readCrsSubstack();
    const state = readCrsCounterState();
    expect(state?.value).toBe(61);
    expect(state?.quote).toMatch(/61/);
    expect(state?.sourceUrl).toBe("https://drivecrs.substack.com/p/where-we-are-heading");
    expect(state?.observedAt).toBe("Wed, 15 Apr 2026 13:00:00 GMT");
  });

  it("stays unchanged when the number is restated", async () => {
    serve(feedClaiming(61));
    await readCrsSubstack();
    clearResponseCache();

    serve(feedClaiming(61));
    const second = await readCrsSubstack();
    expect(second.counter!.previous).toBe(61);
    expect(second.counter!.changed).toBe(false);
  });

  it("reports a change only when a persisted prior differs", async () => {
    serve(feedClaiming(61));
    await readCrsSubstack();
    clearResponseCache();

    serve(feedClaiming(74));
    const moved = await readCrsSubstack();
    expect(moved.counter!.previous).toBe(61);
    expect(moved.counter!.value).toBe(74);
    expect(moved.counter!.changed).toBe(true);
    // And the new value becomes the next run's baseline.
    expect(readCrsCounterState()?.value).toBe(74);
  });

  it("reports a change when the number goes DOWN too", async () => {
    serve(feedClaiming(74));
    await readCrsSubstack();
    clearResponseCache();

    serve(feedClaiming(61));
    const dropped = await readCrsSubstack();
    expect(dropped.counter!.changed).toBe(true);
    expect(dropped.counter!.previous).toBe(74);
  });

  it("treats a lost state file as a new baseline, not as a change", async () => {
    serve(feedClaiming(61));
    await readCrsSubstack();
    mem.files.clear(); // deploy wiped .data/

    serve(feedClaiming(74));
    const rebaselined = await readCrsSubstack();
    expect(rebaselined.counter!.previous).toBeNull();
    expect(rebaselined.counter!.changed).toBe(false);
  });

  it("degrades to no baseline rather than throwing on a corrupt state file", async () => {
    mem.files.set(CRS_COUNTER_FILE, "{ this is not json");
    expect(readCrsCounterState()).toBeNull();

    serve(feedClaiming(61));
    const result = await readCrsSubstack();
    expect(result.counter!.changed).toBe(false);
    expect(result.counter!.previous).toBeNull();
  });

  it("carries the quote and the source post so a human can check the number", async () => {
    serve(feedClaiming(61));
    const result = await readCrsSubstack();
    expect(result.counter!.quote).toMatch(/61 Teams to be exact/);
    expect(result.counter!.label).toMatch(/CRS self-reported/);
    expect(result.counter!.sourceUrl).toMatch(/drivecrs\.substack\.com/);
  });
});

describe("readCrsSubstack", () => {
  it("is always degraded on success — never ok", async () => {
    // The number this reader can NAME is a small fraction of the number CRS
    // says exists. A dashboard showing the extracted count as a total would
    // be wrong, and the health status is what stops that reading.
    serve(feedClaiming(61));
    const result = await readCrsSubstack();
    expect(result.health).toBe("degraded");
    expect(result.schools.length).toBeGreaterThan(0);
    expect(result.message).toMatch(/KNOWN-INCOMPLETE/);
    expect(result.message).toMatch(/FLOOR, not a total/);
  });

  it("resolves institutions out of prose and marks them `building_program`", async () => {
    serve(feedClaiming(61));
    const result = await readCrsSubstack();
    const names = result.schools.map((s) => s.name);
    expect(names).toContain("Purdue University-Main Campus");
    expect(names).toContain("University of Cincinnati-Main Campus");
    // Carries IPEDS's official name forward, not the prose fragment.
    expect(names).not.toContain("Purdue University");
    // The stronger buying signal — mid-decision, not already equipped.
    expect(result.schools.every((s) => s.signal === "building_program")).toBe(true);
  });

  it("abandons an ambiguous name rather than guessing a campus, and says so", async () => {
    serve(feedClaiming(61));
    const result = await readCrsSubstack();
    expect(result.schools.some((s) => /Texas A&M/i.test(s.name))).toBe(false);
    expect(result.message).toMatch(/matched more than one IPEDS institution/);
    expect(result.message).toMatch(/texas a&m/i);
  });

  it("does not mistake drivers, sponsors or racetracks for institutions", async () => {
    serve(feedClaiming(61));
    const names = (await readCrsSubstack()).schools.map((s) => s.name).join(" | ");
    for (const noise of ["Ethan Jacobs", "Charlotte Motor Speedway", "Bitcoin Racing", "Apex"]) {
      expect(names).not.toContain(noise);
    }
  });

  it("is broken when the feed ships items with no body", async () => {
    serve("<rss version='2.0'><channel><item><title>Hi</title></item></channel></rss>");
    const result = await readCrsSubstack();
    expect(result.health).toBe("broken");
    expect(result.schools).toHaveLength(0);
    expect(result.message).toMatch(/0 <item> elements with a body/);
  });

  it("is broken when posts parse but resolve to no institution", async () => {
    // 20 well-formed posts naming no school is a broken extractor, not a
    // CRS that stopped writing about schools.
    serve(`<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
      <channel><item><title>t</title><link>l</link>
      <content:encoded><![CDATA[<p>Our team program had a great weekend.</p>]]></content:encoded>
      </item></channel></rss>`);
    const result = await readCrsSubstack();
    expect(result.health).toBe("broken");
    expect(result.message).toMatch(/resolved 0 institutions/);
  });
});

describe("extractProseCandidates", () => {
  it("takes bare names from an enumeration after a colon", () => {
    const found = extractProseCandidates(
      "We are standing up programs at these schools: Purdue University, Marian University and VT.",
    );
    const enumerated = found.filter((c) => c.enumerated).map((c) => c.text);
    expect(enumerated).toContain("Purdue University");
    // A bare shorthand survives extraction — it is resolveProseNameStrict,
    // not the extractor, that refuses to turn "VT" into a campus. The
    // trailing sentence period rides along; normalization drops it.
    expect(enumerated).toContain("VT.");
    expect(normalizeInstitutionName("VT.")).toBe("vt");
  });

  it("requires an institution word AND two tokens in open prose", () => {
    const found = extractProseCandidates(
      "The student team from Marian University raced. College was mentioned. Ethan Jacobs won.",
    ).filter((c) => !c.enumerated);
    const texts = found.map((c) => c.text);
    expect(texts).toContain("Marian University");
    expect(texts).not.toContain("College");
    expect(texts).not.toContain("Ethan Jacobs");
  });

  it("ignores sentences with no school context at all", () => {
    expect(extractProseCandidates("Apex Fabrication renews its sponsorship.")).toHaveLength(0);
  });

  it("drops phrases longer than a plausible institution name", () => {
    const long =
      "These schools: One Two Three Four Five Six Seven Eight Nine Ten Eleven University";
    expect(extractProseCandidates(long).every((c) => c.text.split(/\s+/).length <= 8)).toBe(true);
  });
});
