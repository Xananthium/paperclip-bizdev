/** Mirrors test/protection-sweep.test.ts's mocking pattern — event_rescore
 * is a self-rescheduling chain built on the identical primitives, so the
 * same two landmines apply:
 *
 * 1. `jobs_dedupe_ux` is UNIQUE ON dedupe_key ALONE, not scoped by tenant.
 * 2. The next slot must be computed from `job.payload.slot`, not the wall
 *    clock, so a retry across local midnight collapses onto the same
 *    successor instead of forking a second chain. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface SponsorRow {
  schoolId: string;
  eventDate: string;
  endDate: string | null;
}

const state = vi.hoisted(() => ({
  tenantSettings: {} as Record<string, unknown>,
  sponsorRows: [] as SponsorRow[],
  sponsorSelectError: null as Error | null,
  selectCallCount: 0,
  leadsByShool: {} as Record<
    string,
    { id: string; score: number | null; scoreTier: string | null; scoreBreakdown: unknown }
  >,
  explanations: {} as Record<string, { score: number; tier: string }>,
}));

// db.select() is called twice per eventRescoreStep invocation, in a fixed
// order: (1) the tenant-settings lookup (.from().where()), (2) the
// event_sponsors ⋈ race_events lookup (.from().innerJoin().where()).
// Call-order tracking, same as test/protection-sweep.test.ts.
vi.mock("@/db/client", () => ({
  sql: {},
  db: {
    select: () => {
      state.selectCallCount += 1;
      const isSponsorLookup = state.selectCallCount % 2 === 0;
      return {
        from: () => ({
          where: async () => [{ settings: state.tenantSettings }],
          innerJoin: () => ({
            where: async () => {
              if (state.sponsorSelectError) throw state.sponsorSelectError;
              if (!isSponsorLookup) throw new Error("unexpected join on tenant lookup");
              return state.sponsorRows;
            },
          }),
        }),
      };
    },
  },
}));
vi.mock("@/worker/queue", () => ({ enqueueJob: vi.fn(async () => undefined) }));
vi.mock("@/scoring/engine", () => ({
  scoreSchool: vi.fn(async (_tenantId: string, schoolId: string) => {
    const e = state.explanations[schoolId] ?? { score: 50, tier: "P3" };
    return { score: e.score, tier: e.tier };
  }),
}));
vi.mock("@/scoring/persist", () => ({ persistScore: vi.fn(async () => undefined) }));
vi.mock("@/pipeline/steps/shared", () => ({
  ensureLead: vi.fn(async (_tenantId: string, schoolId: string) => {
    return (
      state.leadsByShool[schoolId] ?? {
        id: `lead-${schoolId}`,
        score: null,
        scoreTier: null,
        scoreBreakdown: null,
      }
    );
  }),
}));

import { enqueueJob, type Job } from "@/worker/queue";
import { scoreSchool } from "@/scoring/engine";
import { persistScore } from "@/scoring/persist";
import {
  enqueueEventRescore,
  eventRescoreDedupeKey,
  eventRescoreStep,
  RESCORE_BATCH_CAP,
} from "@/pipeline/steps/event-rescore";

const TENANT_A = "11111111-1111-1111-1111-111111111111";
const TENANT_B = "22222222-2222-2222-2222-222222222222";
const EASTERN = "America/New_York";

function job(over: Partial<Job> = {}): Job {
  return {
    id: "job-1",
    tenantId: TENANT_A,
    type: "event_rescore",
    payload: {},
    status: "running",
    attempts: 1,
    maxAttempts: 2,
    runAfter: new Date(),
    lockedAt: new Date(),
    lockedBy: "test",
    lastError: null,
    dedupeKey: null,
    createdAt: new Date(),
    ...over,
  } as Job;
}

function enqueueCall(n = 0) {
  const call = vi.mocked(enqueueJob).mock.calls[n];
  return { tenantId: call[0], type: call[1], payload: call[2], opts: call[3] ?? {} };
}

beforeEach(() => {
  vi.mocked(enqueueJob).mockClear();
  vi.mocked(scoreSchool).mockClear();
  vi.mocked(persistScore).mockClear();
  state.tenantSettings = {};
  state.sponsorRows = [];
  state.sponsorSelectError = null;
  state.selectCallCount = 0;
  state.leadsByShool = {};
  state.explanations = {};
});

afterEach(() => {
  vi.useRealTimers();
});

describe("eventRescoreDedupeKey", () => {
  const slot = new Date("2026-07-20T10:00:00Z"); // 06:00 Eastern

  it("has the documented shape and is namespaced per tenant", () => {
    expect(eventRescoreDedupeKey(TENANT_A, slot, EASTERN)).toBe(
      `event-rescore:${TENANT_A}:2026-07-20`,
    );
    expect(eventRescoreDedupeKey(TENANT_A, slot, EASTERN)).not.toBe(
      eventRescoreDedupeKey(TENANT_B, slot, EASTERN),
    );
  });
});

describe("enqueueEventRescore", () => {
  it("enqueues with the tenant-namespaced dedupe key and carried slot", async () => {
    const slot = new Date("2026-07-20T10:00:00Z");
    await enqueueEventRescore(TENANT_A, slot, EASTERN);

    const { opts, payload, type, tenantId } = enqueueCall();
    expect(tenantId).toBe(TENANT_A);
    expect(type).toBe("event_rescore");
    expect(payload.slot).toBe(slot.toISOString());
    expect(opts.dedupeKey).toBe(eventRescoreDedupeKey(TENANT_A, slot, EASTERN));
    expect(opts.runAfter?.toISOString()).toBe(slot.toISOString());
    expect(opts.maxAttempts).toBe(2);
  });
});

describe("eventRescoreStep rescheduling", () => {
  it("computes the next slot from payload.slot, not the wall clock", async () => {
    vi.setSystemTime(new Date("2026-08-15T09:00:00Z"));
    state.tenantSettings = { timezone: EASTERN };

    await eventRescoreStep(job({ payload: { slot: "2026-07-20T10:00:00.000Z" } }));

    const { opts } = enqueueCall();
    expect(opts.runAfter?.toISOString()).toBe("2026-07-21T10:00:00.000Z");
    expect(opts.dedupeKey).toBe(`event-rescore:${TENANT_A}:2026-07-21`);
  });

  it("never reuses this run's own dedupe key — a pre-06:00 --now bootstrap skips to the NEXT day", async () => {
    // Live incident: bootstrap --now at 04:59 local held key :2026-07-20,
    // successor computed today 06:00 local → same key → onConflictDoNothing
    // dropped it and the chain died on day one.
    state.tenantSettings = { timezone: EASTERN };
    const preSixAm = "2026-07-20T08:59:00.000Z"; // 04:59 Eastern

    await eventRescoreStep(
      job({
        payload: { slot: preSixAm },
        dedupeKey: `event-rescore:${TENANT_A}:2026-07-20`,
      }),
    );

    const { opts } = enqueueCall();
    expect(opts.dedupeKey).toBe(`event-rescore:${TENANT_A}:2026-07-21`);
    expect(opts.runAfter?.toISOString()).toBe("2026-07-21T10:00:00.000Z");
  });

  it("still schedules tomorrow's link when the sweep throws, then rethrows", async () => {
    state.tenantSettings = { timezone: EASTERN };
    state.sponsorSelectError = new Error("db unavailable");

    await expect(
      eventRescoreStep(job({ payload: { slot: "2026-07-20T10:00:00.000Z" } })),
    ).rejects.toThrow("db unavailable");

    expect(vi.mocked(enqueueJob)).toHaveBeenCalledTimes(1);
    expect(enqueueCall().opts.dedupeKey).toBe(`event-rescore:${TENANT_A}:2026-07-21`);
  });
});

describe("eventRescoreStep sweep behavior", () => {
  const slotPayload = { slot: "2026-07-20T10:00:00.000Z" };

  beforeEach(() => {
    vi.setSystemTime(new Date("2026-07-20T10:00:00Z"));
    state.tenantSettings = { timezone: EASTERN };
  });

  it("rescores accounts whose events are upcoming or recently ended, skips old ones", async () => {
    state.sponsorRows = [
      { schoolId: "school-upcoming", eventDate: "2026-08-01", endDate: null },
      { schoolId: "school-recent", eventDate: "2026-07-10", endDate: null },
      { schoolId: "school-ancient", eventDate: "2025-01-01", endDate: null },
    ];

    await eventRescoreStep(job({ payload: slotPayload }));

    const scored = vi.mocked(scoreSchool).mock.calls.map((c) => c[1]);
    expect(scored).toContain("school-upcoming");
    expect(scored).toContain("school-recent");
    expect(scored).not.toContain("school-ancient");
  });

  it("rescores an account once even when it sponsors several due events", async () => {
    state.sponsorRows = [
      { schoolId: "school-1", eventDate: "2026-08-01", endDate: null },
      { schoolId: "school-1", eventDate: "2026-09-01", endDate: null },
    ];

    await eventRescoreStep(job({ payload: slotPayload }));

    expect(vi.mocked(scoreSchool)).toHaveBeenCalledTimes(1);
  });

  it("persists only when the rounded score or tier changed", async () => {
    state.sponsorRows = [
      { schoolId: "school-changed", eventDate: "2026-08-01", endDate: null },
      { schoolId: "school-same", eventDate: "2026-08-01", endDate: null },
    ];
    state.leadsByShool = {
      "school-changed": { id: "lead-c", score: 40, scoreTier: "P3", scoreBreakdown: {} },
      "school-same": { id: "lead-s", score: 50, scoreTier: "P3", scoreBreakdown: {} },
    };
    state.explanations = {
      "school-changed": { score: 50.4, tier: "P3" }, // rounds to 50 ≠ 40 → persist
      "school-same": { score: 50.4, tier: "P3" }, // rounds to 50 = 50 → skip
    };

    await eventRescoreStep(job({ payload: slotPayload }));

    const persisted = vi.mocked(persistScore).mock.calls.map((c) => c[1]);
    expect(persisted).toEqual(["lead-c"]);
  });

  it("persists when the lead has no breakdown yet, even at the same score", async () => {
    state.sponsorRows = [{ schoolId: "school-fresh", eventDate: "2026-08-01", endDate: null }];
    state.leadsByShool = {
      "school-fresh": { id: "lead-f", score: 50, scoreTier: "P3", scoreBreakdown: null },
    };
    state.explanations = { "school-fresh": { score: 50, tier: "P3" } };

    await eventRescoreStep(job({ payload: slotPayload }));

    expect(vi.mocked(persistScore)).toHaveBeenCalledTimes(1);
  });

  it("caps the nightly batch", async () => {
    state.sponsorRows = Array.from({ length: RESCORE_BATCH_CAP + 25 }, (_, i) => ({
      schoolId: `school-${i}`,
      eventDate: "2026-08-01",
      endDate: null,
    }));

    await eventRescoreStep(job({ payload: slotPayload }));

    expect(vi.mocked(scoreSchool).mock.calls.length).toBe(RESCORE_BATCH_CAP);
  });
});
