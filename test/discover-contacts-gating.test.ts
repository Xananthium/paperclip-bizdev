/** Characterization of `discoverContactsStep` — the gate that decides
 * whether a school is ever contacted at all.
 *
 * Written BEFORE changing this file, to pin what it does today. Two of the
 * behaviours below are bugs we are about to fix, and they are pinned
 * deliberately so the fix has to change a test on purpose rather than by
 * accident:
 *
 *   - a school marked `unreachable` gets ZERO enrichment attempts (this is
 *     why 17 WAF-blocked accounts, including the flagship universities, have
 *     no contacts);
 *   - a tool name with no branch in the dispatch chain silently runs the
 *     sitemap route instead.
 *
 * When those change, update the tests marked CHANGES IN STAGE 1.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  school: {} as Record<string, unknown>,
  sendable: null as Record<string, unknown> | null,
  decision: { tool: "crawl_staff_directory", args: {}, viaAI: false } as {
    tool: string;
    args: Record<string, unknown>;
    viaAI: boolean;
  },
  /** URLs handed to fetchPage, in order — the fingerprint of which tactic ran. */
  fetched: [] as string[],
  updates: [] as Record<string, unknown>[],
  enqueued: [] as { type: string; payload: Record<string, unknown>; opts?: Record<string, unknown> }[],
  stages: [] as string[],
}));

vi.mock("@/db/client", () => ({
  sql: {},
  db: {
    update: () => ({
      set: (v: Record<string, unknown>) => {
        state.updates.push(v);
        return { where: async () => undefined };
      },
    }),
    insert: () => ({ values: () => ({ onConflictDoNothing: async () => undefined }) }),
  },
}));

vi.mock("@/pipeline/steps/shared", () => ({
  getSchool: async () => state.school,
  getTenant: async () => ({ id: "t1", settings: {} }),
  ensureLead: async () => ({ id: "lead-1" }),
  sendableContact: async () => state.sendable,
  setLeadStage: async (_id: string, stage: string) => {
    state.stages.push(stage);
  },
}));

vi.mock("@/pipeline/orchestrator", () => ({
  decideTool: async () => state.decision,
}));

vi.mock("@/worker/queue", () => ({
  enqueueJob: async (
    _tenantId: string,
    type: string,
    payload: Record<string, unknown>,
    opts?: Record<string, unknown>,
  ) => {
    state.enqueued.push({ type, payload, opts });
  },
}));

vi.mock("@/crawler/fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/crawler/fetch")>()),
  fetchPage: async (url: string) => {
    state.fetched.push(url);
    return { url, page: null, failure: "error" as const };
  },
}));

import { discoverContactsStep } from "@/pipeline/steps/discover-contacts";

const JOB = {
  id: "job-1",
  tenantId: "t1",
  type: "discover_contacts" as const,
  payload: {} as Record<string, unknown>,
};

function job(payload: Record<string, unknown>) {
  return { ...JOB, payload } as never;
}

beforeEach(() => {
  state.school = {
    id: "s1",
    name: "Example College",
    websiteUrl: "https://example.edu/",
    crawlStatus: "crawled",
  };
  state.sendable = null;
  state.decision = { tool: "crawl_staff_directory", args: {}, viaAI: false };
  state.fetched = [];
  state.updates = [];
  state.enqueued = [];
  state.stages = [];
});

describe("early exits", () => {
  it("does no enrichment when a sendable contact already exists", async () => {
    state.sendable = { email: "coach@example.edu" };
    await discoverContactsStep(job({ schoolId: "s1" }));
    expect(state.fetched).toEqual([]);
    expect(state.stages).toContain("contacts_found");
    expect(state.enqueued.map((e) => e.type)).toEqual(["score_lead"]);
  });

  it("does no enrichment when the school has no website URL", async () => {
    state.school = { ...state.school, websiteUrl: null };
    await discoverContactsStep(job({ schoolId: "s1" }));
    expect(state.fetched).toEqual([]);
  });

  /** CHANGES IN STAGE 1 — this early-return is the bug being fixed. */
  it("CURRENT: a school marked unreachable gets zero enrichment attempts", async () => {
    state.school = { ...state.school, crawlStatus: "unreachable" };
    await discoverContactsStep(job({ schoolId: "s1" }));
    expect(state.fetched).toEqual([]);
    expect(state.updates).toEqual([]);
    // It still moves the lead along — it just never tries to find anyone.
    expect(state.enqueued.map((e) => e.type)).toEqual(["score_lead"]);
  });
});

describe("exhaustion", () => {
  it("marks the school exhausted once every tactic has been tried", async () => {
    await discoverContactsStep(
      job({
        schoolId: "s1",
        tried: ["crawl_staff_directory", "crawl_athletics_pages", "recrawl_with_sitemap"],
      }),
    );
    expect(state.updates).toEqual([{ crawlStatus: "exhausted" }]);
    expect(state.fetched).toEqual([]);
  });

  it("marks the school exhausted when the router picks mark_exhausted", async () => {
    state.decision = { tool: "mark_exhausted", args: {}, viaAI: true };
    await discoverContactsStep(job({ schoolId: "s1" }));
    expect(state.updates).toEqual([{ crawlStatus: "exhausted" }]);
  });
});

describe("tactic dispatch", () => {
  it("crawl_staff_directory fetches the staff paths", async () => {
    await discoverContactsStep(job({ schoolId: "s1" }));
    expect(state.fetched[0]).toBe("https://example.edu/staff");
  });

  it("honours a path_hint ahead of the default staff paths", async () => {
    state.decision = { tool: "crawl_staff_directory", args: { path_hint: "/our-team" }, viaAI: true };
    await discoverContactsStep(job({ schoolId: "s1" }));
    expect(state.fetched[0]).toBe("https://example.edu/our-team");
  });

  it("crawl_athletics_pages fetches the athletics paths", async () => {
    state.decision = { tool: "crawl_athletics_pages", args: {}, viaAI: true };
    await discoverContactsStep(job({ schoolId: "s1" }));
    expect(state.fetched[0]).toBe("https://example.edu/athletics");
  });

  /** CHANGES IN STAGE 1 — dispatch becomes an exhaustive lookup table. */
  it("CURRENT: an unrecognised tool name silently runs the sitemap route", async () => {
    state.decision = { tool: "not_a_real_tool", args: {}, viaAI: true };
    await discoverContactsStep(job({ schoolId: "s1" }));
    expect(state.fetched[0]).toBe("https://example.edu/sitemap.xml");
  });
});

describe("retry loop", () => {
  it("re-enqueues with the tactic recorded when nothing was found", async () => {
    await discoverContactsStep(job({ schoolId: "s1" }));
    const retry = state.enqueued.find((e) => e.type === "discover_contacts");
    expect(retry?.payload.tried).toEqual(["crawl_staff_directory"]);
  });

  /** CHANGES IN STAGE 1 — the key gains a runId so a re-run is possible.
   * `jobs_dedupe_ux` is globally unique, so round N for a school can be
   * enqueued exactly once, ever: a second pipeline run over the same school
   * silently drops its retries. */
  it("CURRENT: the retry dedupe key has no run identifier", async () => {
    await discoverContactsStep(job({ schoolId: "s1", tried: ["crawl_staff_directory"] }));
    const retry = state.enqueued.find((e) => e.type === "discover_contacts");
    expect(retry?.opts?.dedupeKey).toBe("discover_contacts:s1:2");
  });
});
