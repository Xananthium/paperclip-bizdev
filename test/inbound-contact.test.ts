/** Blueprint acceptance test 1: a contact-form lead creates ONE deduped
 * account and a research/teardown task — never a promotional sequence.
 * Also pins: opt-in via CONTACT_FORM_TENANT_SLUG (unset = 404, the live
 * multi-tenant deployment's state), honeypot swallows bots, and visitor
 * statements are recorded as reported claims, not facts. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface InsertRecord {
  table: string;
  values: Record<string, unknown>;
}

const state: {
  inserted: InsertRecord[];
  enqueued: { type: string; payload: Record<string, unknown> }[];
  schools: Record<string, unknown>[];
  contactsByEmail: Record<string, unknown>[];
} = { inserted: [], enqueued: [], schools: [], contactsByEmail: [] };

let tableNames: Map<unknown, string>;

vi.mock("@/db/client", () => ({
  db: {
    select: (projection?: Record<string, unknown>) => ({
      from: (table: unknown) => ({
        where: () => {
          const name = tableNames.get(table);
          if (name === "tenants") return Promise.resolve([{ id: "t1", slug: "discnxt" }]);
          if (name === "schools") return Promise.resolve(state.schools);
          if (name === "contacts") return Promise.resolve(state.contactsByEmail);
          if (name === "leads") return Promise.resolve([{ id: "lead-1" }]);
          return Promise.resolve([]);
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: (values: Record<string, unknown>) => {
        const name = tableNames.get(table) ?? "other";
        state.inserted.push({ table: name, values });
        const row = { id: `${name}-new`, ...values };
        return {
          returning: () => Promise.resolve([row]),
          onConflictDoNothing: () => ({
            returning: () => Promise.resolve([row]),
          }),
          then: (resolve: (v: unknown) => unknown) => resolve(undefined),
        };
      },
    }),
    update: () => ({ set: () => ({ where: () => Promise.resolve() }) }),
  },
  sql: {},
}));

vi.mock("@/worker/queue", () => ({
  enqueueJob: vi.fn(async (_tenant: string, type: string, payload: Record<string, unknown>) => {
    state.enqueued.push({ type, payload });
  }),
}));

import { schools, contacts, notes, tenants, leads, auditEvents, activityEvents } from "@/db/schema";
import { POST } from "@/../app/api/contact/route";

function makeReq(body: Record<string, unknown>, ip = "1.2.3.4"): Request {
  return new Request("https://x.test/api/contact", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });
}

const VALID = {
  name: "Jamie Owner",
  business: "Jamie's Candles",
  email: "jamie@jamiescandles.com",
  currentUrl: "https://www.jamiescandles.com",
  platform: "Wix",
  goals: "want an owned site",
};

beforeEach(() => {
  tableNames = new Map<unknown, string>([
    [schools, "schools"],
    [contacts, "contacts"],
    [notes, "notes"],
    [tenants, "tenants"],
    [leads, "leads"],
    [auditEvents, "audit_events"],
    [activityEvents, "activity_events"],
  ]);
  state.inserted = [];
  state.enqueued = [];
  state.schools = [];
  state.contactsByEmail = [];
  process.env.CONTACT_FORM_TENANT_SLUG = "discnxt";
});

afterEach(() => {
  delete process.env.CONTACT_FORM_TENANT_SLUG;
});

describe("POST /api/contact", () => {
  it("404s when CONTACT_FORM_TENANT_SLUG is unset (opt-in only)", async () => {
    delete process.env.CONTACT_FORM_TENANT_SLUG;
    const res = await POST(makeReq(VALID));
    expect(res.status).toBe(404);
  });

  it("creates account + contact + research crawl, claims as reported, no sequence", async () => {
    const res = await POST(makeReq(VALID, "9.9.9.1"));
    expect(res.status).toBe(200);

    const school = state.inserted.find((i) => i.table === "schools");
    expect(school?.values).toMatchObject({ type: "company", source: "manual" });

    const contact = state.inserted.find((i) => i.table === "contacts");
    expect(contact?.values).toMatchObject({
      email: "jamie@jamiescandles.com",
      emailConfidence: "found",
    });

    // Visitor statements land as a reported_claim note, never a signal/fact.
    const note = state.inserted.find((i) => i.table === "notes");
    expect(String(note?.values.body)).toContain("reported_claim");
    expect(String(note?.values.body)).toContain("Wix");

    // Research crawl enqueued; NOTHING draft/sequence-shaped on this path.
    expect(state.enqueued.map((j) => j.type)).toEqual(["crawl_site"]);

    // Immutable audit written.
    const audit = state.inserted.find((i) => i.table === "audit_events");
    expect(audit?.values).toMatchObject({ eventType: "inbound.contact.submitted" });
  });

  it("dedupes onto an existing account by site domain — no second school row", async () => {
    state.schools = [
      { id: "school-1", websiteUrl: "https://jamiescandles.com", name: "Jamie's Candles" },
    ];
    const res = await POST(makeReq(VALID, "9.9.9.2"));
    expect(res.status).toBe(200);
    expect(state.inserted.find((i) => i.table === "schools")).toBeUndefined();
  });

  it("honeypot submissions get a receipt and record nothing", async () => {
    const res = await POST(makeReq({ ...VALID, website: "http://spam.example" }, "9.9.9.3"));
    expect(res.status).toBe(200);
    expect(state.inserted).toHaveLength(0);
    expect(state.enqueued).toHaveLength(0);
  });

  it("rate-limits a hammering IP", async () => {
    let last: Response | null = null;
    for (let i = 0; i < 12; i++) {
      last = await POST(makeReq(VALID, "6.6.6.6"));
    }
    expect(last!.status).toBe(429);
  });
});
