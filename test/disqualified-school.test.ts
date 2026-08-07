/** A disqualified account must be left alone — everywhere.
 *
 * "Not a prospect" has to mean more than hiding a row. If it only filtered
 * the worklist, the pipeline would keep crawling their servers, keep
 * spending budget, and — worst — a job already sitting in the queue could
 * still produce a draft for an account someone deliberately ruled out. For
 * a `do_not_contact` disqualification that is the difference between
 * honouring the request and ignoring it.
 *
 * So the guard exists at three points and each is pinned here: crawl,
 * enrichment, and immediately before an email is written.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  school: {} as Record<string, unknown>,
  enqueued: [] as string[],
  inserts: [] as string[],
  updates: [] as Record<string, unknown>[],
  fetched: [] as string[],
}));

vi.mock("@/db/client", () => ({
  sql: {},
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [],
          orderBy: () => ({
            limit: async () => [],
            then: (res: (r: unknown) => void) => res([]),
          }),
          then: (res: (r: unknown) => void) => res([]),
        }),
      }),
    }),
    update: () => ({
      set: (v: Record<string, unknown>) => {
        state.updates.push(v);
        return { where: async () => undefined };
      },
    }),
    insert: () => ({
      values: (v: Record<string, unknown>) => {
        state.inserts.push(JSON.stringify(v).slice(0, 40));
        const done = Promise.resolve(undefined);
        return Object.assign(done, {
          onConflictDoNothing: () =>
            Object.assign(Promise.resolve(undefined), { returning: async () => [] }),
          returning: async () => [],
        });
      },
    }),
  },
}));

vi.mock("@/pipeline/steps/shared", () => ({
  getSchool: async () => state.school,
  getTenant: async () => ({ id: "t1", name: "T", settings: {}, branding: {} }),
  getPack: async () => ({ config: { crawlPriorityPatterns: [] } }),
  ensureLead: async () => ({ id: "lead-1", score: 90 }),
  sendableContact: async () => ({ id: "c1", email: "coach@example.edu", name: "Pat" }),
  setLeadStage: async () => {},
  getDetectedSignals: async () => [],
  // Esports-shaped pack: no lanes, no sequence — lane matching returns null
  // and the draft path behaves exactly as before the sequence port.
  packLanes: () => [],
  matchLane: () => null,
  sequenceShouldStop: async () => null,
  resolveGreetingName: () => "Pat",
}));

vi.mock("@/worker/queue", () => ({
  enqueueJob: async (_t: string, type: string) => {
    state.enqueued.push(type);
  },
}));

vi.mock("@/activity/emit", () => ({ emitActivity: async () => {} }));

vi.mock("@/crawler/fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/crawler/fetch")>()),
  crawlSite: async (url: string) => {
    state.fetched.push(url);
    return { pagesVisited: [], mailtos: [], failures: 0 };
  },
}));

import { crawlSiteStep } from "@/pipeline/steps/crawl-site";
import { discoverContactsStep } from "@/pipeline/steps/discover-contacts";
import { draftEmailStep } from "@/pipeline/steps/draft-email";

const job = { id: "j1", tenantId: "t1", type: "x" as never, payload: { schoolId: "s1" } } as never;

function school(over: Record<string, unknown> = {}) {
  return {
    id: "s1",
    name: "Closed College",
    websiteUrl: "https://closed.edu/",
    athleticsUrl: null,
    crawlStatus: "crawled",
    disqualifiedAt: null,
    disqualifiedReason: null,
    ...over,
  };
}

beforeEach(() => {
  state.school = school();
  state.enqueued = [];
  state.inserts = [];
  state.updates = [];
  state.fetched = [];
});

describe("a disqualified school is never crawled", () => {
  it("stops before touching their servers", async () => {
    state.school = school({ disqualifiedAt: new Date(), disqualifiedReason: "closed" });
    await crawlSiteStep(job);
    expect(state.fetched).toEqual([]);
    expect(state.enqueued).toEqual([]);
    expect(state.updates).toEqual([]);
  });

  it("still crawls a normal school", async () => {
    await crawlSiteStep(job);
    expect(state.fetched).toEqual(["https://closed.edu/"]);
  });
});

describe("a disqualified school is never enriched", () => {
  it("does no enrichment and queues nothing", async () => {
    state.school = school({ disqualifiedAt: new Date(), disqualifiedReason: "do_not_contact" });
    await discoverContactsStep(job);
    expect(state.enqueued).toEqual([]);
  });
});

describe("a disqualified school is never drafted to", () => {
  it("writes no email even when a queued job reaches the draft step", async () => {
    // The realistic failure: discover_contacts ran and queued a draft, THEN
    // someone ruled the account out. The queued job must not slip through.
    state.school = school({ disqualifiedAt: new Date(), disqualifiedReason: "do_not_contact" });
    await draftEmailStep(job);
    expect(state.inserts).toEqual([]);
  });

  it("does NOT short-circuit a school that is in play", async () => {
    // With templates mocked to empty, a school in play runs on until the
    // template lookup fails. That failure is the proof the guard let it
    // through — a silent `return` would resolve instead of throwing.
    await expect(draftEmailStep(job)).rejects.toThrow(/template/);
  });
});
