/** Map-hunt resilience — the fixes from the first live broken hunt
 * (2026-08-13, map:US-PA: every public Overpass mirror busy at European
 * midday):
 * 1. a broken hunt re-enqueues itself a few hours out (capped) instead of
 *    silently waiting for tomorrow's sweep;
 * 2. pack defaultStates entries that are already canonical ("US-PA") no
 *    longer get double-prefixed to "US-US-PA" (which failed the territory
 *    grammar and silently degraded to a whole-US hunt);
 * 3. /api/discover refuses states outside the tenant's configured territory
 *    (the US-IL stray-click incident). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeDefaultState } from "../src/territory";

const TENANT_ID = "11d93e3d-6d2f-4cc3-af94-d9970baec2ab";

const state = vi.hoisted(() => ({
  discovery: { candidates: [] as unknown[], health: "broken", problems: ["busy"], ok: false },
  enqueued: [] as { type: string; payload: Record<string, unknown>; opts: Record<string, unknown> }[],
  territoryCodes: ["US-PA"] as string[] | undefined,
}));

vi.mock("@/discovery/overpass", () => ({
  discoverBusinesses: async () => state.discovery,
}));

vi.mock("@/pipeline/steps/shared", () => ({
  getPack: async () => ({
    config: { discoveryHints: { osmCategories: ["shop=gift"] } },
  }),
}));

vi.mock("@/db/client", () => ({
  sql: {},
  db: {
    select: () => ({
      from: () => ({
        where: async () => [],
      }),
    }),
    insert: () => ({
      values: () => ({
        returning: async () => [{ id: "school-1" }],
      }),
    }),
  },
}));

vi.mock("@/activity/emit", () => ({
  emitActivity: vi.fn(async () => undefined),
}));

vi.mock("@/worker/queue", () => ({
  enqueueJob: vi.fn(async (tenantId: string, type: string, payload: Record<string, unknown>, opts: Record<string, unknown>) => {
    state.enqueued.push({ type, payload, opts });
  }),
}));

vi.mock("@/auth/session", () => ({
  requireAuth: vi.fn(async () => ({
    user: { id: "u1", email: "owner@example.com", name: "Owner" },
    tenant: {
      id: TENANT_ID,
      slug: "discnxt",
      name: "Discnxt",
      branding: {},
      settings: state.territoryCodes ? { territoryCodes: state.territoryCodes } : {},
      createdAt: new Date(),
    },
    role: "owner" as const,
  })),
}));

import { discoverSchools } from "../src/pipeline/steps/discover-schools";
import { POST as discoverPost } from "../app/api/discover/route";

function job(payload: Record<string, unknown>) {
  return {
    id: "job-1",
    tenantId: TENANT_ID,
    type: "discover_schools",
    payload,
    attempts: 1,
    maxAttempts: 3,
  } as Parameters<typeof discoverSchools>[0];
}

function discoverRequest(usState: string): Request {
  return new Request("http://localhost/api/discover", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ state: usState, limit: 25 }),
  });
}

const EMPTY_CTX = { params: Promise.resolve({}) };

beforeEach(() => {
  state.discovery = { candidates: [], health: "broken", problems: ["busy"], ok: false };
  state.enqueued = [];
  state.territoryCodes = ["US-PA"];
});

describe("normalizeDefaultState", () => {
  it("prefixes bare US states and passes canonical codes through", () => {
    expect(normalizeDefaultState("PA")).toBe("US-PA");
    expect(normalizeDefaultState(" pa ")).toBe("US-PA");
    expect(normalizeDefaultState("US-PA")).toBe("US-PA");
    expect(normalizeDefaultState("de-by")).toBe("DE-BY");
  });
});

describe("broken map hunt retries same-day", () => {
  it("re-enqueues the hunt ~4h out with a retry-suffixed dedupe key", async () => {
    await discoverSchools(job({ territory: "US-PA", limit: 25 }));
    const retries = state.enqueued.filter((e) => e.type === "discover_schools");
    expect(retries).toHaveLength(1);
    const retry = retries[0];
    expect(retry.payload).toMatchObject({ territory: "US-PA", discoveryRetry: 1 });
    expect(String(retry.opts.dedupeKey)).toMatch(/:retry1$/);
    const runAfter = retry.opts.runAfter as Date;
    const deltaH = (runAfter.getTime() - Date.now()) / 3_600_000;
    expect(deltaH).toBeGreaterThan(3.9);
    expect(deltaH).toBeLessThan(4.1);
  });

  it("caps at 2 retries — a dead network can't loop", async () => {
    await discoverSchools(job({ territory: "US-PA", limit: 25, discoveryRetry: 2 }));
    expect(state.enqueued.filter((e) => e.type === "discover_schools")).toHaveLength(0);
  });

  it("does not retry a healthy hunt", async () => {
    state.discovery = { candidates: [], health: "Overpass OK — 0", problems: [], ok: true };
    await discoverSchools(job({ territory: "US-PA", limit: 25 }));
    expect(state.enqueued.filter((e) => e.type === "discover_schools")).toHaveLength(0);
  });
});

describe("POST /api/discover territory gate", () => {
  it("refuses a state outside the configured territory", async () => {
    const res = await discoverPost(discoverRequest("IL"), EMPTY_CTX);
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error).toBe("territory_not_configured");
    expect(state.enqueued).toHaveLength(0);
  });

  it("accepts a state inside the territory", async () => {
    const res = await discoverPost(discoverRequest("PA"), EMPTY_CTX);
    expect(res.status).toBe(200);
    expect(state.enqueued).toHaveLength(1);
  });

  it("accepts anything when no territory is configured (legacy behavior)", async () => {
    state.territoryCodes = undefined;
    const res = await discoverPost(discoverRequest("IL"), EMPTY_CTX);
    expect(res.status).toBe(200);
  });

  it("accepts any US state for a whole-US territory", async () => {
    state.territoryCodes = ["US"];
    const res = await discoverPost(discoverRequest("WI"), EMPTY_CTX);
    expect(res.status).toBe(200);
  });
});
