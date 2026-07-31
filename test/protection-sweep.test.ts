/** Mirrors test/daily-discovery.test.ts's mocking pattern and the two
 * landmines it documents — the SAME ones apply here, since protection-sweep
 * is a self-rescheduling chain built on the identical primitives:
 *
 * 1. `jobs_dedupe_ux` is UNIQUE ON dedupe_key ALONE, not scoped by tenant.
 * 2. The next slot must be computed from `job.payload.slot`, not the wall
 *    clock, so a retry across local midnight collapses onto the same
 *    successor instead of forking a second chain. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface ActiveRow {
  id: string;
  schoolId: string;
  status: "pending_review" | "accepted";
  reviewDueAt: Date;
  protectionExpiresAt: Date;
}

const state = vi.hoisted(() => ({
  tenantSettings: {} as Record<string, unknown>,
  activeRows: [] as ActiveRow[],
  accountsSelectError: null as Error | null,
  selectCallCount: 0,
  updateCalls: [] as Array<{ id: string; values: Record<string, unknown> }>,
}));

// db.select() is called twice per protectionSweepStep invocation, in a
// fixed order: (1) the tenant-settings lookup, (2) the protected-accounts
// lookup. Tracking call order (rather than table identity) is simpler and
// is explicitly sanctioned for this test — see the task brief.
vi.mock("@/db/client", () => ({
  sql: {},
  db: {
    select: () => {
      state.selectCallCount += 1;
      const isAccountsLookup = state.selectCallCount % 2 === 0;
      return {
        from: () => ({
          where: async () => {
            if (isAccountsLookup) {
              if (state.accountsSelectError) throw state.accountsSelectError;
              return state.activeRows;
            }
            return [{ settings: state.tenantSettings }];
          },
        }),
      };
    },
    update: () => ({
      set: (values: Record<string, unknown>) => ({
        where: async () => {
          state.updateCalls.push({ id: "unknown", values });
        },
      }),
    }),
  },
}));
vi.mock("@/worker/queue", () => ({ enqueueJob: vi.fn(async () => undefined) }));
vi.mock("@/activity/emit", () => ({ emitActivity: vi.fn(async () => undefined) }));

import { enqueueJob } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";
import type { Job } from "@/worker/queue";
import {
  enqueueProtectionSweep,
  protectionSweepDedupeKey,
  protectionSweepStep,
} from "@/pipeline/steps/protection-sweep";

const TENANT_A = "11111111-1111-1111-1111-111111111111";
const TENANT_B = "22222222-2222-2222-2222-222222222222";
const EASTERN = "America/New_York";

function job(over: Partial<Job> = {}): Job {
  return {
    id: "job-1",
    tenantId: TENANT_A,
    type: "protection_sweep",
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
  vi.mocked(emitActivity).mockClear();
  state.tenantSettings = {};
  state.activeRows = [];
  state.accountsSelectError = null;
  state.selectCallCount = 0;
  state.updateCalls = [];
});

afterEach(() => {
  vi.useRealTimers();
});

/* ------------------------------------------------------------------ *
 * The dedupe key
 * ------------------------------------------------------------------ */

describe("protectionSweepDedupeKey", () => {
  const slot = new Date("2026-07-20T10:00:00Z"); // 06:00 Eastern

  it("has the documented shape", () => {
    expect(protectionSweepDedupeKey(TENANT_A, slot, EASTERN)).toBe(
      `protection-sweep:${TENANT_A}:2026-07-20`,
    );
  });

  it("is namespaced per tenant", () => {
    // jobs_dedupe_ux is unique on dedupe_key alone, so two tenants sharing a
    // key means one of them silently gets no job.
    expect(protectionSweepDedupeKey(TENANT_A, slot, EASTERN)).not.toBe(
      protectionSweepDedupeKey(TENANT_B, slot, EASTERN),
    );
    expect(protectionSweepDedupeKey(TENANT_A, slot, EASTERN)).toContain(TENANT_A);
  });

  it("is stable for the same tenant and local day", () => {
    const later = new Date("2026-07-20T14:00:00Z");
    expect(protectionSweepDedupeKey(TENANT_A, slot, EASTERN)).toBe(
      protectionSweepDedupeKey(TENANT_A, later, EASTERN),
    );
  });
});

/* ------------------------------------------------------------------ *
 * enqueueProtectionSweep
 * ------------------------------------------------------------------ */

describe("enqueueProtectionSweep", () => {
  it("enqueues with the tenant-namespaced dedupe key and carried slot", async () => {
    const slot = new Date("2026-07-20T10:00:00Z");
    await enqueueProtectionSweep(TENANT_A, slot, EASTERN);

    const { opts, payload, type, tenantId } = enqueueCall();
    expect(tenantId).toBe(TENANT_A);
    expect(type).toBe("protection_sweep");
    expect(payload.slot).toBe(slot.toISOString());
    expect(opts.dedupeKey).toBe(protectionSweepDedupeKey(TENANT_A, slot, EASTERN));
    expect(opts.runAfter?.toISOString()).toBe(slot.toISOString());
    expect(opts.maxAttempts).toBe(2);
  });
});

/* ------------------------------------------------------------------ *
 * protectionSweepStep rescheduling
 * ------------------------------------------------------------------ */

describe("protectionSweepStep rescheduling", () => {
  it("computes the next slot from payload.slot, not the wall clock", async () => {
    vi.setSystemTime(new Date("2026-08-15T09:00:00Z"));
    state.tenantSettings = { timezone: EASTERN };

    await protectionSweepStep(job({ payload: { slot: "2026-07-20T10:00:00.000Z" } }));

    const { opts } = enqueueCall();
    expect(opts.runAfter?.toISOString()).toBe("2026-07-21T10:00:00.000Z");
    expect(opts.dedupeKey).toBe(`protection-sweep:${TENANT_A}:2026-07-21`);
  });

  it("computes the SAME next slot on a retry that crossed local midnight", async () => {
    state.tenantSettings = { timezone: EASTERN };
    const slot = "2026-07-20T10:00:00.000Z";

    vi.setSystemTime(new Date("2026-07-20T23:00:00Z")); // 19:00 Eastern
    await protectionSweepStep(job({ payload: { slot }, attempts: 1 }));

    vi.setSystemTime(new Date("2026-07-21T05:00:00Z")); // 01:00 Eastern, NEXT day
    await protectionSweepStep(job({ payload: { slot }, attempts: 2 }));

    expect(vi.mocked(enqueueJob)).toHaveBeenCalledTimes(2);
    expect(enqueueCall(0).opts.dedupeKey).toBe(enqueueCall(1).opts.dedupeKey);
    expect(enqueueCall(0).opts.runAfter?.toISOString()).toBe(
      enqueueCall(1).opts.runAfter?.toISOString(),
    );
  });

  it("never reuses this run's own dedupe key — a pre-06:00 --now bootstrap skips to the NEXT day", async () => {
    // Same landmine event_rescore hit live: a --now bootstrap before 06:00
    // local holds today's key, the successor computes to today 06:00 →
    // same key → onConflictDoNothing drops it and the chain dies.
    state.tenantSettings = { timezone: EASTERN };

    await protectionSweepStep(
      job({
        payload: { slot: "2026-07-20T08:59:00.000Z" }, // 04:59 Eastern
        dedupeKey: `protection-sweep:${TENANT_A}:2026-07-20`,
      }),
    );

    const { opts } = enqueueCall();
    expect(opts.dedupeKey).toBe(`protection-sweep:${TENANT_A}:2026-07-21`);
    expect(opts.runAfter?.toISOString()).toBe("2026-07-21T10:00:00.000Z");
  });

  it("falls back to runAfter, then to now, when payload.slot is absent", async () => {
    state.tenantSettings = { timezone: EASTERN };
    await protectionSweepStep(
      job({ payload: {}, runAfter: new Date("2026-07-20T10:00:00.000Z") }),
    );
    expect(enqueueCall().opts.runAfter?.toISOString()).toBe("2026-07-21T10:00:00.000Z");
  });

  it("still schedules tomorrow's link when the sweep throws, then rethrows", async () => {
    // Same reasoning as dailyDiscoveryStep: without this, one bad night
    // would end the chain with nothing but a failed job row to show for it.
    state.tenantSettings = { timezone: EASTERN };
    state.accountsSelectError = new Error("db unavailable");

    await expect(
      protectionSweepStep(job({ payload: { slot: "2026-07-20T10:00:00.000Z" } })),
    ).rejects.toThrow("db unavailable");

    expect(vi.mocked(enqueueJob)).toHaveBeenCalledTimes(1);
    expect(enqueueCall().opts.dedupeKey).toBe(`protection-sweep:${TENANT_A}:2026-07-21`);
  });

  it("namespaces the successor key by the tenant that ran it", async () => {
    state.tenantSettings = { timezone: EASTERN };
    await protectionSweepStep(
      job({ tenantId: TENANT_A, payload: { slot: "2026-07-20T10:00:00.000Z" } }),
    );
    await protectionSweepStep(
      job({ tenantId: TENANT_B, payload: { slot: "2026-07-20T10:00:00.000Z" } }),
    );

    expect(enqueueCall(0).opts.dedupeKey).toBe(`protection-sweep:${TENANT_A}:2026-07-21`);
    expect(enqueueCall(1).opts.dedupeKey).toBe(`protection-sweep:${TENANT_B}:2026-07-21`);
    expect(enqueueCall(0).opts.dedupeKey).not.toBe(enqueueCall(1).opts.dedupeKey);
  });

  it("caps retries at 2 so a bad night does not thrash the sweep", async () => {
    state.tenantSettings = { timezone: EASTERN };
    await protectionSweepStep(job({ payload: { slot: "2026-07-20T10:00:00.000Z" } }));
    expect(enqueueCall().opts.maxAttempts).toBe(2);
  });
});

/* ------------------------------------------------------------------ *
 * Sweep behavior: deemed-accept and expiry
 * ------------------------------------------------------------------ */

describe("protectionSweepStep sweep behavior", () => {
  it("deems a pending_review row accepted once its review window has elapsed, without a decider", async () => {
    vi.setSystemTime(new Date("2026-07-20T10:00:00Z"));
    state.tenantSettings = { timezone: EASTERN };
    state.activeRows = [
      {
        id: "reg-1",
        schoolId: "school-1",
        status: "pending_review",
        reviewDueAt: new Date("2026-07-19T10:00:00Z"), // overdue
        protectionExpiresAt: new Date("2028-07-20T10:00:00Z"),
      },
    ];

    await protectionSweepStep(job({ payload: { slot: "2026-07-20T10:00:00.000Z" } }));

    expect(state.updateCalls).toHaveLength(1);
    expect(state.updateCalls[0].values).toMatchObject({ status: "accepted" });
    expect(state.updateCalls[0].values.decidedByUserId).toBeUndefined();

    expect(emitActivity).toHaveBeenCalledWith(
      TENANT_A,
      "protection_accepted",
      expect.any(String),
      expect.objectContaining({ schoolId: "school-1", meta: expect.objectContaining({ deemed: true }) }),
    );
  });

  it("expires an accepted row once its protection window has elapsed", async () => {
    vi.setSystemTime(new Date("2026-07-20T10:00:00Z"));
    state.tenantSettings = { timezone: EASTERN };
    state.activeRows = [
      {
        id: "reg-2",
        schoolId: "school-2",
        status: "accepted",
        reviewDueAt: new Date("2020-01-01T00:00:00Z"),
        protectionExpiresAt: new Date("2026-07-19T10:00:00Z"), // overdue
      },
    ];

    await protectionSweepStep(job({ payload: { slot: "2026-07-20T10:00:00.000Z" } }));

    expect(state.updateCalls).toHaveLength(1);
    expect(state.updateCalls[0].values).toMatchObject({ status: "expired" });

    expect(emitActivity).toHaveBeenCalledWith(
      TENANT_A,
      "protection_expired",
      expect.any(String),
      expect.objectContaining({ schoolId: "school-2" }),
    );
  });

  it("leaves rows that are not yet due untouched", async () => {
    vi.setSystemTime(new Date("2026-07-20T10:00:00Z"));
    state.tenantSettings = { timezone: EASTERN };
    state.activeRows = [
      {
        id: "reg-3",
        schoolId: "school-3",
        status: "pending_review",
        reviewDueAt: new Date("2026-07-25T10:00:00Z"), // not yet due
        protectionExpiresAt: new Date("2028-01-01T00:00:00Z"),
      },
    ];

    await protectionSweepStep(job({ payload: { slot: "2026-07-20T10:00:00.000Z" } }));

    expect(state.updateCalls).toHaveLength(0);
    expect(emitActivity).not.toHaveBeenCalled();
  });
});
