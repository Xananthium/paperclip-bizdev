/** Feature gating for the Insights API surface: a tenant without the
 * `insights` feature gets 404 (not 403 — the surface shouldn't even be
 * enumerable), a flagged tenant gets through, and a beta tenant inherits
 * everything. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const TENANT_ID = "11d93e3d-6d2f-4cc3-af94-d9970baec2ab";

const state = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
}));

vi.mock("@/db/client", () => ({
  sql: {},
  db: {
    select: () => ({
      from: () => ({
        where: (..._args: unknown[]) => {
          const chain = {
            orderBy: () => ({ limit: async () => [], }),
          };
          const asPromise = Promise.resolve([]);
          return Object.assign(asPromise, chain, { orderBy: () => Object.assign(Promise.resolve([]), { limit: async () => [] }) });
        },
      }),
    }),
  },
}));

vi.mock("@/auth/session", () => ({
  requireAuth: vi.fn(async () => ({
    user: { id: "u1", email: "owner@example.com", name: "Owner" },
    tenant: {
      id: TENANT_ID,
      slug: "acme",
      name: "Acme",
      branding: {},
      settings: state.settings,
      createdAt: new Date(),
    },
    role: "owner" as const,
  })),
}));

import { GET as catalogGet } from "../app/api/insights/catalog/route";
import { GET as reportsGet } from "../app/api/insights/reports/route";

const CTX = { params: Promise.resolve({}) };
const req = (url = "http://localhost/api/insights/catalog") => new Request(url);

beforeEach(() => {
  state.settings = {};
});

describe("insights API gating", () => {
  it("404s when the feature is off (default)", async () => {
    const res = await catalogGet(req(), CTX);
    expect(res.status).toBe(404);
  });

  it("serves the catalog when the feature flag is on", async () => {
    state.settings = { features: { insights: true } };
    const res = await catalogGet(req(), CTX);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.metrics.length).toBeGreaterThan(20);
    expect(body.dataSources.length).toBeGreaterThan(8);
    // Serialized catalog never leaks SQL expressions.
    expect(JSON.stringify(body)).not.toContain("drizzle");
  });

  it("beta tenants inherit the feature without the flag", async () => {
    state.settings = { betaProgram: true };
    const res = await catalogGet(req(), CTX);
    expect(res.status).toBe(200);
  });

  it("gates the reports list the same way", async () => {
    const off = await reportsGet(req("http://localhost/api/insights/reports"), CTX);
    expect(off.status).toBe(404);
    state.settings = { features: { insights: true } };
    const on = await reportsGet(req("http://localhost/api/insights/reports"), CTX);
    expect(on.status).toBe(200);
  });
});
