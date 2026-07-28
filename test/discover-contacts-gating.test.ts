/** `discoverContactsStep` — the gate that decides whether a school is ever
 * contacted.
 *
 * Originally written to pin the pre-fix behaviour; the three entries marked
 * WAS below record what changed and why, so the history of this gate is
 * readable from the test file rather than only from git.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  school: {} as Record<string, unknown>,
  sendable: null as Record<string, unknown> | null,
  /** Rows returned for the enrichment_attempts lookup. */
  attempts: [] as { tactic: string }[],
  /** Rows returned for the pages.links lookup (athletics host mining). */
  pageLinks: [] as { links: { url: string; label: string }[] }[],
  decision: { tool: "crawl_athletics_domain", args: {}, viaAI: false } as {
    tool: string;
    args: Record<string, unknown>;
    viaAI: boolean;
  },
  fetched: [] as string[],
  updates: [] as Record<string, unknown>[],
  inserts: [] as { table: string; values: Record<string, unknown> }[],
  enqueued: [] as { type: string; payload: Record<string, unknown>; opts?: Record<string, unknown> }[],
  stages: [] as string[],
  /** The tactic list actually offered to the router. */
  offered: [] as string[],
}));

/** Queries are told apart by their SELECT projection rather than by the
 * drizzle table object, which carries its name behind internal symbols.
 * `{ tactic }` is the attempts lookup; `{ links }` is the page-link mining. */
vi.mock("@/db/client", () => ({
  sql: {},
  db: {
    select: (projection: Record<string, unknown> = {}) => {
      const keys = Object.keys(projection);
      const rows: unknown[] = keys.includes("tactic")
        ? state.attempts
        : keys.includes("links")
          ? state.pageLinks
          : [];
      const result = {
        where: () => ({
          limit: async () => rows,
          then: (res: (r: unknown) => void) => res(rows),
        }),
      };
      return { from: () => result };
    },
    update: () => ({
      set: (v: Record<string, unknown>) => {
        state.updates.push(v);
        return { where: async () => undefined };
      },
    }),
    insert: (table: unknown) => ({
      values: (v: Record<string, unknown>) => {
        // The attempts insert is the only one carrying a `tactic`.
        const kind = "tactic" in v ? "enrichment_attempts" : "contacts";
        state.inserts.push({ table: kind, values: v });
        const done = Promise.resolve(undefined);
        return Object.assign(done, { onConflictDoNothing: async () => undefined });
      },
    }),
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
  decideTool: async (input: { allowed: string[] }) => {
    state.offered = input.allowed;
    return state.decision;
  },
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
    return { url, page: null, failure: "error" as const, statusCode: 0, fromCache: false };
  },
}));

vi.mock("@/crawler/robots", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/crawler/robots")>()),
  getDomainState: async () => ({ blocked: false, robotsTxt: null, crawlDelayMs: 0 }),
}));

vi.mock("@/crawler/sitemap", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/crawler/sitemap")>()),
  discoverUrlsFromSitemaps: async () => ["https://example.edu/about/staff-directory"],
}));

import { discoverContactsStep } from "@/pipeline/steps/discover-contacts";

const JOB = { id: "job-1", tenantId: "t1", type: "discover_contacts" as const };

function job(payload: Record<string, unknown>) {
  return { ...JOB, payload } as never;
}

beforeEach(() => {
  state.school = {
    id: "s1",
    name: "Example College",
    websiteUrl: "https://example.edu/",
    athleticsUrl: null,
    crawlStatus: "crawled",
  };
  state.sendable = null;
  state.attempts = [];
  state.pageLinks = [];
  state.decision = { tool: "crawl_athletics_domain", args: {}, viaAI: false };
  state.fetched = [];
  state.updates = [];
  state.inserts = [];
  state.enqueued = [];
  state.stages = [];
  state.offered = [];
});

describe("early exits", () => {
  it("does no enrichment when a sendable contact already exists", async () => {
    state.sendable = { email: "coach@example.edu" };
    await discoverContactsStep(job({ schoolId: "s1", runId: "r1" }));
    expect(state.fetched).toEqual([]);
    expect(state.stages).toContain("contacts_found");
    expect(state.enqueued.map((e) => e.type)).toEqual(["score_lead"]);
  });

  it("stops only when there is neither a website nor an athletics URL", async () => {
    state.school = { ...state.school, websiteUrl: null, athleticsUrl: null };
    await discoverContactsStep(job({ schoolId: "s1", runId: "r1" }));
    expect(state.fetched).toEqual([]);
  });

  /** WAS: an `unreachable` school returned immediately and got zero
   * attempts — the reason 17 WAF-blocked accounts had no contacts. */
  it("a blocked school still gets the athletics tactic", async () => {
    state.school = { ...state.school, crawlStatus: "blocked", athleticsUrl: "https://goeagles.com" };
    await discoverContactsStep(job({ schoolId: "s1", runId: "r1" }));
    expect(state.fetched.some((u) => u.startsWith("https://goeagles.com/"))).toBe(true);
  });

  it("a blocked school is never OFFERED a same-domain tactic", async () => {
    // Retrying a WAF that already refused us wastes ~7 requests a round and
    // teaches it we are worth blocking. The router can only pick from what
    // it is offered, so the filtering is the guarantee.
    state.school = { ...state.school, crawlStatus: "blocked", athleticsUrl: "https://goeagles.com" };
    await discoverContactsStep(job({ schoolId: "s1", runId: "r1" }));
    expect(state.offered).toEqual(["crawl_athletics_domain", "mark_exhausted"]);
  });

  it("a healthy school is offered every tactic", async () => {
    await discoverContactsStep(job({ schoolId: "s1", runId: "r1" }));
    expect(state.offered).toContain("crawl_staff_directory");
    expect(state.offered).toContain("recrawl_with_sitemap");
  });
});

describe("exhaustion", () => {
  it("marks the school exhausted once every tactic has been tried this run", async () => {
    state.attempts = [
      { tactic: "crawl_athletics_domain" },
      { tactic: "crawl_staff_directory" },
      { tactic: "crawl_athletics_pages" },
      { tactic: "recrawl_with_sitemap" },
    ];
    await discoverContactsStep(job({ schoolId: "s1", runId: "r1" }));
    expect(state.updates).toEqual([{ crawlStatus: "exhausted" }]);
    expect(state.fetched).toEqual([]);
  });

  it("a new runId gives a school a completely fresh set of tactics", async () => {
    // Attempts are scoped to a run, so a school exhausted yesterday is not
    // exhausted today — which is what makes re-running the pipeline useful.
    state.attempts = [];
    await discoverContactsStep(job({ schoolId: "s1", runId: "run-2" }));
    expect(state.updates).toEqual([]);
    expect(state.offered).toHaveLength(5);
  });

  it("marks the school exhausted when the router picks mark_exhausted", async () => {
    state.decision = { tool: "mark_exhausted", args: {}, viaAI: true };
    await discoverContactsStep(job({ schoolId: "s1", runId: "r1" }));
    expect(state.updates).toEqual([{ crawlStatus: "exhausted" }]);
  });
});

describe("tactic dispatch", () => {
  it("crawl_athletics_domain uses a human-set athletics URL", async () => {
    state.school = { ...state.school, athleticsUrl: "https://emueagles.com" };
    await discoverContactsStep(job({ schoolId: "s1", runId: "r1" }));
    expect(state.fetched[0]).toBe("https://emueagles.com/staff-directory");
  });

  it("crawl_athletics_domain mines the athletics host from stored links", async () => {
    state.pageLinks = [
      { links: [{ url: "https://gobulldogs.com/sports", label: "Athletics" }] },
    ];
    await discoverContactsStep(job({ schoolId: "s1", runId: "r1" }));
    expect(state.fetched[0]).toBe("https://gobulldogs.com/staff-directory");
  });

  it("crawl_staff_directory fetches the staff paths", async () => {
    state.decision = { tool: "crawl_staff_directory", args: {}, viaAI: true };
    await discoverContactsStep(job({ schoolId: "s1", runId: "r1" }));
    expect(state.fetched[0]).toBe("https://example.edu/staff");
  });

  it("honours a path_hint ahead of the default staff paths", async () => {
    state.decision = { tool: "crawl_staff_directory", args: { path_hint: "/our-team" }, viaAI: true };
    await discoverContactsStep(job({ schoolId: "s1", runId: "r1" }));
    expect(state.fetched[0]).toBe("https://example.edu/our-team");
  });

  it("crawl_athletics_pages fetches the on-domain athletics paths", async () => {
    state.decision = { tool: "crawl_athletics_pages", args: {}, viaAI: true };
    await discoverContactsStep(job({ schoolId: "s1", runId: "r1" }));
    expect(state.fetched[0]).toBe("https://example.edu/athletics");
  });

  /** WAS: an unrecognised name silently ran the sitemap route. The dispatch
   * table is now `satisfies Record<EnrichmentToolName, …>`, so an unhandled
   * tactic is a compile error instead. */
  it("recrawl_with_sitemap fetches URLs the sitemap actually advertises", async () => {
    state.decision = { tool: "recrawl_with_sitemap", args: {}, viaAI: true };
    await discoverContactsStep(job({ schoolId: "s1", runId: "r1" }));
    expect(state.fetched).toContain("https://example.edu/about/staff-directory");
    expect(state.fetched).not.toContain("https://example.edu/sitemap.xml");
  });
});

describe("attempt logging", () => {
  it("records every attempt against the run, with its outcome", async () => {
    state.school = { ...state.school, athleticsUrl: "https://emueagles.com" };
    await discoverContactsStep(job({ schoolId: "s1", runId: "run-7" }));
    const attempt = state.inserts.find((i) => i.table === "enrichment_attempts");
    expect(attempt?.values).toMatchObject({
      tactic: "crawl_athletics_domain",
      runId: "run-7",
      outcome: "empty",
      contactsFound: 0,
    });
  });
});

describe("retry loop", () => {
  /** WAS: the dedupe key was `discover_contacts:<schoolId>:<n>`, and
   * jobs_dedupe_ux is GLOBALLY unique — so round N for a school could be
   * enqueued exactly once, ever, and a second run silently did nothing. */
  it("carries the runId in the dedupe key so a later run is not swallowed", async () => {
    await discoverContactsStep(job({ schoolId: "s1", runId: "run-9", round: 1 }));
    const retry = state.enqueued.find((e) => e.type === "discover_contacts");
    expect(retry?.opts?.dedupeKey).toBe("discover_contacts:s1:run-9:2");
    expect(retry?.payload).toMatchObject({ runId: "run-9", round: 2 });
  });
});
