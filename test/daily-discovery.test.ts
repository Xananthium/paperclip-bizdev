/** (h) Daily-job scheduling — the dedupe key and the slot anchor.
 *
 * Two independent ways this chain can go wrong silently:
 *
 * 1. `jobs_dedupe_ux` is UNIQUE ON dedupe_key ALONE — it is not scoped by
 *    tenant. An unscoped key like `daily:2026-07-20` means the first tenant
 *    to enqueue for a given day wins and every other tenant's insert is
 *    swallowed by onConflictDoNothing. No error, no row, no discovery. The
 *    tenant id in the middle of the key is the entire defence.
 *
 * 2. The next slot is computed from `job.payload.slot`, NOT the wall clock.
 *    The handler reschedules on both the success and the failure path, so a
 *    retry re-enters it; if the next slot were read off the clock, a retry
 *    that crossed local midnight would compute a DIFFERENT day, produce a
 *    different dedupe key, and fork a second daily chain running alongside
 *    the first. Anchoring on the immutable payload makes every attempt
 *    compute the same key, so onConflictDoNothing collapses them to one. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  settings: { timezone: undefined as string | undefined } as Record<string, unknown>,
  sweepError: null as Error | null,
}));

vi.mock("@/db/client", () => ({
  sql: {},
  db: {
    select: () => ({ from: () => ({ where: async () => [{ settings: state.settings }] }) }),
  },
}));
vi.mock("@/worker/queue", () => ({ enqueueJob: vi.fn(async () => undefined) }));
vi.mock("@/activity/emit", () => ({ emitActivity: vi.fn(async () => undefined) }));
vi.mock("@/discovery/feeds", () => ({
  discoverFromFeeds: vi.fn(async () => {
    if (state.sweepError) throw state.sweepError;
    return {
      sweep: { results: [], schools: [], health: "ok", problems: [] },
      skipped: 0,
      evaluated: 0,
      inserted: 0,
      alreadyKnown: 0,
      rejected: 0,
      insertedSchoolIds: [],
    };
  }),
  CIL_LEAGUES: [],
}));

import { enqueueJob, type Job } from "@/worker/queue";
import {
  dailyDedupeKey,
  dailyDiscoveryStep,
  localDateString,
  nextDailyRun,
  resolveTimeZone,
} from "@/pipeline/steps/daily-discovery";

const TENANT_A = "11111111-1111-1111-1111-111111111111";
const TENANT_B = "22222222-2222-2222-2222-222222222222";
const EASTERN = "America/New_York";

function job(over: Partial<Job> = {}): Job {
  return {
    id: "job-1",
    tenantId: TENANT_A,
    type: "daily_discovery",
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

/** The (tenantId, type, payload, opts) tuple of the Nth enqueueJob call. */
function enqueueCall(n = 0) {
  const call = vi.mocked(enqueueJob).mock.calls[n];
  return {
    tenantId: call[0],
    type: call[1],
    payload: call[2],
    opts: call[3] ?? {},
  };
}

beforeEach(() => {
  vi.mocked(enqueueJob).mockClear();
  state.settings = {};
  state.sweepError = null;
});

afterEach(() => {
  vi.useRealTimers();
});

/* ------------------------------------------------------------------ *
 * The dedupe key
 * ------------------------------------------------------------------ */

describe("dailyDedupeKey", () => {
  const slot = new Date("2026-07-20T10:00:00Z"); // 06:00 Eastern

  it("has the exact documented shape", () => {
    expect(dailyDedupeKey(TENANT_A, slot, EASTERN)).toBe(
      `daily-discovery:${TENANT_A}:2026-07-20`,
    );
  });

  it("is namespaced per tenant", () => {
    // THE assertion. jobs_dedupe_ux is unique on dedupe_key alone, so two
    // tenants sharing a key means one of them silently gets no job.
    expect(dailyDedupeKey(TENANT_A, slot, EASTERN)).not.toBe(
      dailyDedupeKey(TENANT_B, slot, EASTERN),
    );
    expect(dailyDedupeKey(TENANT_A, slot, EASTERN)).toContain(TENANT_A);
  });

  it("is stable for the same tenant and local day", () => {
    // Two instants four hours apart on the same Eastern calendar day must
    // collapse to one key — that is what makes the retry path idempotent.
    const later = new Date("2026-07-20T14:00:00Z");
    expect(dailyDedupeKey(TENANT_A, slot, EASTERN)).toBe(
      dailyDedupeKey(TENANT_A, later, EASTERN),
    );
  });

  it("uses the LOCAL calendar day, not the UTC one", () => {
    // 2026-07-20T02:00Z is still 2026-07-19 in New York.
    const lateEvening = new Date("2026-07-20T02:00:00Z");
    expect(dailyDedupeKey(TENANT_A, lateEvening, EASTERN)).toBe(
      `daily-discovery:${TENANT_A}:2026-07-19`,
    );
    expect(dailyDedupeKey(TENANT_A, lateEvening, "UTC")).toBe(
      `daily-discovery:${TENANT_A}:2026-07-20`,
    );
  });
});

describe("nextDailyRun", () => {
  it("targets 06:00 local", () => {
    const next = nextDailyRun(new Date("2026-07-20T10:30:00Z"), EASTERN);
    expect(localDateString(next, EASTERN)).toBe("2026-07-21");
    expect(next.toISOString()).toBe("2026-07-21T10:00:00.000Z"); // 06:00 EDT
  });

  it("returns today's slot when it is still ahead", () => {
    const next = nextDailyRun(new Date("2026-07-20T04:00:00Z"), EASTERN); // 00:00 EDT
    expect(next.toISOString()).toBe("2026-07-20T10:00:00.000Z");
  });

  it("is strictly forward — never returns the anchor itself", () => {
    const slot = new Date("2026-07-20T10:00:00.000Z");
    expect(nextDailyRun(slot, EASTERN).getTime()).toBeGreaterThan(slot.getTime());
  });

  it("holds 06:00 local across a DST transition", () => {
    // US DST ends at 02:00 on 2026-11-01, so 06:00 on that day is already
    // EST. 06:00 LOCAL is what stays fixed; the UTC instant moves by an
    // hour, which is exactly why this arithmetic goes through Intl rather
    // than adding 24h to a timestamp.
    const summer = nextDailyRun(new Date("2026-07-20T12:00:00Z"), EASTERN);
    const acrossTransition = nextDailyRun(new Date("2026-10-31T12:00:00Z"), EASTERN);

    expect(summer.toISOString()).toBe("2026-07-21T10:00:00.000Z"); // 06:00 EDT
    expect(acrossTransition.toISOString()).toBe("2026-11-01T11:00:00.000Z"); // 06:00 EST
    expect(localDateString(acrossTransition, EASTERN)).toBe("2026-11-01");

    // Naive +24h from the previous slot would have landed an hour early.
    const naive = new Date(Date.parse("2026-10-31T10:00:00Z") + 24 * 60 * 60 * 1000);
    expect(naive.toISOString()).not.toBe(acrossTransition.toISOString());
  });

  it("rolls over month and year ends", () => {
    expect(localDateString(nextDailyRun(new Date("2026-12-31T20:00:00Z"), EASTERN), EASTERN)).toBe(
      "2027-01-01",
    );
    expect(localDateString(nextDailyRun(new Date("2026-01-31T20:00:00Z"), EASTERN), EASTERN)).toBe(
      "2026-02-01",
    );
  });
});

describe("resolveTimeZone", () => {
  it("falls back to Eastern for unset or invalid zones", () => {
    expect(resolveTimeZone(undefined)).toBe(EASTERN);
    // A typo in tenant settings must not stop the chain dead.
    expect(resolveTimeZone("Amrica/New_Yrok")).toBe(EASTERN);
  });

  it("honours a valid zone", () => {
    expect(resolveTimeZone("Europe/London")).toBe("Europe/London");
  });
});

/* ------------------------------------------------------------------ *
 * The slot anchor
 * ------------------------------------------------------------------ */

describe("dailyDiscoveryStep rescheduling", () => {
  it("computes the next slot from payload.slot, not the wall clock", async () => {
    // Wall clock is deliberately WEEKS away from the job's slot. If the
    // handler read the clock, it would schedule 2026-08-16.
    vi.setSystemTime(new Date("2026-08-15T09:00:00Z"));
    state.settings = { timezone: EASTERN };

    await dailyDiscoveryStep(job({ payload: { slot: "2026-07-20T10:00:00.000Z" } }));

    const { opts } = enqueueCall();
    expect(opts.runAfter?.toISOString()).toBe("2026-07-21T10:00:00.000Z");
    expect(opts.dedupeKey).toBe(`daily-discovery:${TENANT_A}:2026-07-21`);
  });

  it("computes the SAME next slot on a retry that crossed local midnight", async () => {
    // This is the fork the payload anchor exists to prevent.
    state.settings = { timezone: EASTERN };
    const slot = "2026-07-20T10:00:00.000Z";

    vi.setSystemTime(new Date("2026-07-20T23:00:00Z")); // 19:00 Eastern
    await dailyDiscoveryStep(job({ payload: { slot }, attempts: 1 }));

    vi.setSystemTime(new Date("2026-07-21T05:00:00Z")); // 01:00 Eastern, NEXT day
    await dailyDiscoveryStep(job({ payload: { slot }, attempts: 2 }));

    expect(vi.mocked(enqueueJob)).toHaveBeenCalledTimes(2);
    expect(enqueueCall(0).opts.dedupeKey).toBe(enqueueCall(1).opts.dedupeKey);
    expect(enqueueCall(0).opts.runAfter?.toISOString()).toBe(
      enqueueCall(1).opts.runAfter?.toISOString(),
    );
    // Same key ⇒ enqueueJob's onConflictDoNothing collapses attempt 2 into
    // a no-op ⇒ exactly one row for tomorrow, however many attempts ran.
  });

  it("carries the slot forward in the payload so the chain stays anchored", async () => {
    state.settings = { timezone: EASTERN };
    await dailyDiscoveryStep(job({ payload: { slot: "2026-07-20T10:00:00.000Z" } }));

    const { payload } = enqueueCall();
    expect(payload.slot).toBe("2026-07-21T10:00:00.000Z");
  });

  it("falls back to runAfter, then to now, when payload.slot is absent", async () => {
    state.settings = { timezone: EASTERN };
    await dailyDiscoveryStep(
      job({ payload: {}, runAfter: new Date("2026-07-20T10:00:00.000Z") }),
    );
    expect(enqueueCall().opts.runAfter?.toISOString()).toBe("2026-07-21T10:00:00.000Z");
  });

  it("still schedules tomorrow when the sweep throws, then rethrows", async () => {
    // If it only rescheduled on success, one bad day would end the chain
    // forever with nothing but a failed job row to show for it.
    state.settings = { timezone: EASTERN };
    state.sweepError = new Error("CIL proxy is down");

    await expect(
      dailyDiscoveryStep(job({ payload: { slot: "2026-07-20T10:00:00.000Z" } })),
    ).rejects.toThrow("CIL proxy is down");

    expect(vi.mocked(enqueueJob)).toHaveBeenCalledTimes(1);
    expect(enqueueCall().opts.dedupeKey).toBe(`daily-discovery:${TENANT_A}:2026-07-21`);
  });

  it("stops the chain when the tenant switches discovery off", async () => {
    // Off means genuinely off — no successor enqueued, not merely hidden.
    state.settings = { timezone: EASTERN, dailyDiscoveryEnabled: false };
    await dailyDiscoveryStep(job({ payload: { slot: "2026-07-20T10:00:00.000Z" } }));
    expect(vi.mocked(enqueueJob)).not.toHaveBeenCalled();
  });

  it("keeps sweeping for tenants bootstrapped before the setting existed", async () => {
    // Only an explicit `false` disables; `undefined` must not.
    state.settings = { timezone: EASTERN };
    await dailyDiscoveryStep(job({ payload: { slot: "2026-07-20T10:00:00.000Z" } }));
    expect(vi.mocked(enqueueJob)).toHaveBeenCalledTimes(1);
  });

  it("carries a tuned limit forward so the chain stays tuned", async () => {
    state.settings = { timezone: EASTERN };
    await dailyDiscoveryStep(job({ payload: { slot: "2026-07-20T10:00:00.000Z", limit: 25 } }));
    expect(enqueueCall().payload.limit).toBe(25);
  });

  it("namespaces the successor key by the tenant that ran it", async () => {
    state.settings = { timezone: EASTERN };
    await dailyDiscoveryStep(
      job({ tenantId: TENANT_A, payload: { slot: "2026-07-20T10:00:00.000Z" } }),
    );
    await dailyDiscoveryStep(
      job({ tenantId: TENANT_B, payload: { slot: "2026-07-20T10:00:00.000Z" } }),
    );

    expect(enqueueCall(0).opts.dedupeKey).toBe(`daily-discovery:${TENANT_A}:2026-07-21`);
    expect(enqueueCall(1).opts.dedupeKey).toBe(`daily-discovery:${TENANT_B}:2026-07-21`);
    // Neither tenant can starve the other for that day.
    expect(enqueueCall(0).opts.dedupeKey).not.toBe(enqueueCall(1).opts.dedupeKey);
  });

  it("caps retries at 2 so a bad day does not thrash a full feed sweep", async () => {
    state.settings = { timezone: EASTERN };
    await dailyDiscoveryStep(job({ payload: { slot: "2026-07-20T10:00:00.000Z" } }));
    expect(enqueueCall().opts.maxAttempts).toBe(2);
  });
});
