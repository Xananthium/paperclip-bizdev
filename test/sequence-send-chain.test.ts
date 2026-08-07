/** sendEmailStep's sequence duties: the pre-send stop recheck (the spec's
 * "recheck authoritative events immediately before sending") and the
 * post-send next-step enqueue, which exists ONLY for packs carrying a
 * config.sequence — the live esports pack has none, so its sends must keep
 * today's exact post-send behavior (track_followup and nothing else). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emails, contacts, suppressions, emailConnections, leads } from "@/db/schema";

const state = vi.hoisted(() => ({
  packConfig: {} as Record<string, unknown>,
  stopReason: null as string | null,
  enqueued: [] as { type: string; payload: Record<string, unknown>; opts: Record<string, unknown> }[],
  activity: [] as { type: string; message: string }[],
  updates: [] as Record<string, unknown>[],
  sends: 0,
  queues: new Map<unknown, unknown[][]>(),
}));

function nextFor(table: unknown): unknown[] {
  const queue = state.queues.get(table);
  if (!queue || queue.length === 0) {
    throw new Error("test db stub: no queued result for this select");
  }
  return queue.shift()!;
}

vi.mock("@/db/client", () => ({
  db: {
    select: () => ({
      from: (table: unknown) => ({
        where: async () => nextFor(table),
      }),
    }),
    update: () => ({
      set: (v: Record<string, unknown>) => {
        state.updates.push(v);
        return { where: async () => undefined };
      },
    }),
    insert: () => ({ values: async () => undefined }),
  },
}));

vi.mock("@/adapters/email/registry", () => ({
  requireEmailProvider: () => ({
    type: "smtp",
    send: async () => {
      state.sends += 1;
      return { providerMessageId: "pm-1", providerThreadId: "pt-1", messageIdHeader: "<m@1>" };
    },
  }),
}));

vi.mock("@/worker/queue", () => ({
  enqueueJob: async (
    _t: string,
    type: string,
    payload: Record<string, unknown>,
    opts: Record<string, unknown> = {},
  ) => {
    state.enqueued.push({ type, payload, opts });
  },
}));

vi.mock("@/activity/emit", () => ({
  emitActivity: async (_t: string, type: string, message: string) => {
    state.activity.push({ type, message });
  },
}));

vi.mock("@/pipeline/steps/shared", () => ({
  getTenant: async () => ({ settings: { dailySendCap: 25 } }),
  getPack: async () => ({ id: "pack-1", key: "k", config: state.packConfig }),
  sequenceShouldStop: async () => state.stopReason,
  setLeadStage: async () => {},
}));

import { sendEmailStep } from "@/pipeline/steps/send-email";

const SEQ_CONFIG = {
  sequence: {
    businessDaysOnly: true,
    steps: [
      { step: 1, day: 1, channel: "email", templatePrefix: "seq1" },
      { step: 2, day: 1, channel: "manual", note: "LinkedIn: verify role by hand." },
      { step: 3, day: 4, channel: "email", templateKey: "seq3_followup1" },
    ],
  },
};

function email(over: Record<string, unknown> = {}) {
  return {
    id: "email-1",
    tenantId: "t1",
    leadId: "lead-1",
    contactId: "contact-1",
    connectionId: "conn-1",
    subject: "hi",
    bodyHtml: "<div>hello</div>",
    bodyText: "hello",
    status: "approved",
    trackingToken: "tok-1",
    sequenceStep: 1,
    draftSource: "template",
    ...over,
  };
}

function seed(over: Record<string, unknown> = {}): void {
  state.queues = new Map<unknown, unknown[][]>([
    [emails, [[email(over)], [{ count: 0 }]]],
    [contacts, [[{ id: "contact-1", name: "Pat", email: "pat@x.com", emailConfidence: "found" }]]],
    [suppressions, [[]]],
    [emailConnections, [[{ id: "conn-1", provider: "smtp", status: "active" }]]],
    [leads, [[{ id: "lead-1", schoolId: "school-1" }]]],
  ]);
}

const job = { id: "j1", tenantId: "t1", type: "send_email", payload: { emailId: "email-1" } } as never;

beforeEach(() => {
  process.env.SENDING_ENABLED = "true";
  state.packConfig = {};
  state.stopReason = null;
  state.enqueued = [];
  state.activity = [];
  state.updates = [];
  state.sends = 0;
});

afterEach(() => {
  delete process.env.SENDING_ENABLED;
});

describe("esports no-op (pack without config.sequence)", () => {
  it("sends and enqueues ONLY track_followup — no next sequence step", async () => {
    seed();
    await sendEmailStep(job);
    expect(state.sends).toBe(1);
    expect(state.enqueued.map((e) => e.type)).toEqual(["track_followup"]);
  });
});

describe("pre-send stop recheck", () => {
  it("cancels instead of sending when a stop reason appeared since approval", async () => {
    state.packConfig = SEQ_CONFIG.sequence ? SEQ_CONFIG : {};
    state.stopReason = "reply_received";
    seed();
    await sendEmailStep(job);
    expect(state.sends).toBe(0);
    expect(state.updates.some((u) => u.status === "cancelled")).toBe(true);
    expect(
      state.updates.find((u) => u.status === "cancelled")?.lastError,
    ).toContain("reply_received");
    expect(state.enqueued).toEqual([]);
  });
});

describe("post-send next-step enqueue (sequence packs only)", () => {
  beforeEach(() => {
    state.packConfig = SEQ_CONFIG;
  });

  it("enqueues the next email step with the sequence's day offset and dedupe key", async () => {
    seed({ sequenceStep: 1 });
    await sendEmailStep(job);
    expect(state.sends).toBe(1);
    const next = state.enqueued.find((e) => e.type === "draft_email");
    expect(next).toBeDefined();
    expect(next!.payload).toEqual({ schoolId: "school-1", step: 3 });
    expect(next!.opts.dedupeKey).toBe("draft_email:school-1:step3");
    const runAfter = next!.opts.runAfter as Date;
    expect(runAfter.getTime()).toBeGreaterThan(Date.now());
    // Day 1 → day 4 is a 3-day offset (weekend roll may extend, never shrink).
    expect(runAfter.getTime() - Date.now()).toBeGreaterThanOrEqual(3 * 86_400_000 - 60_000);
  });

  it("surfaces the manual LinkedIn step between the two emails as activity", async () => {
    seed({ sequenceStep: 1 });
    await sendEmailStep(job);
    const manual = state.activity.find((a) => a.type === "pipeline_kicked");
    expect(manual?.message).toContain("Manual step 2");
    expect(manual?.message).toContain("LinkedIn");
  });

  it("stops after the last email step", async () => {
    seed({ sequenceStep: 3 });
    await sendEmailStep(job);
    expect(state.enqueued.map((e) => e.type)).toEqual(["track_followup"]);
  });

  it("a manual (hand-written) send never starts the cadence", async () => {
    seed({ sequenceStep: 1, draftSource: "manual" });
    await sendEmailStep(job);
    expect(state.enqueued.map((e) => e.type)).toEqual(["track_followup"]);
  });
});
