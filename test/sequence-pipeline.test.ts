/** draftEmailStep across packs and sequence steps.
 *
 * Two contracts pinned here:
 *
 *  1. The esports no-op — a pack config WITHOUT lanes/sequence (the live
 *     esports-simracing pack) must behave exactly as before the sequence
 *     port: same template choice (the esports intent split), same
 *     unconditional company skip with the same activity reason, and no
 *     follow-up steps (a step>1 job for such a pack is a silent skip).
 *
 *  2. The sequence/lane opt-in — a pack that DOES set config.sequence and
 *     config.lanes routes step>1 drafts via templateKey/templatePrefix,
 *     bypasses the score gate on follow-ups (sequenceShouldStop governs
 *     them), stamps sequenceStep on the row, and drafts company accounts
 *     when a lane claims them.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { emails, emailConnections, emailTemplates } from "@/db/schema";

const state = vi.hoisted(() => ({
  school: {} as Record<string, unknown>,
  pack: {} as Record<string, unknown>,
  tenantSettings: {} as Record<string, unknown>,
  lead: { id: "lead-1", score: 90 } as Record<string, unknown>,
  detectedSignals: [] as Record<string, unknown>[],
  stopReason: null as string | null,
  inserts: [] as Record<string, unknown>[],
  activity: [] as { type: string; message: string; meta: Record<string, unknown> }[],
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
        where: () => ({
          then(res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) {
            return Promise.resolve()
              .then(() => nextFor(table))
              .then(res, rej);
          },
          orderBy: () => ({
            then(res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) {
              return Promise.resolve()
                .then(() => nextFor(table))
                .then(res, rej);
            },
            limit: async () => nextFor(table),
          }),
        }),
      }),
    }),
    update: () => ({ set: () => ({ where: async () => undefined }) }),
    insert: () => ({
      values: async (v: Record<string, unknown>) => {
        state.inserts.push(v);
      },
    }),
  },
}));

vi.mock("@/pipeline/steps/shared", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/pipeline/steps/shared")>();
  return {
    ...orig, // real packLanes + matchLane — the routing under test
    getSchool: async () => state.school,
    getTenant: async () => ({
      id: "t1",
      name: "T",
      settings: state.tenantSettings,
      branding: {},
    }),
    getPack: async () => state.pack,
    ensureLead: async () => state.lead,
    sendableContact: async () => ({
      id: "c1",
      email: "pat@example.com",
      name: "Pat Doe",
      title: "Director",
    }),
    getDetectedSignals: async () => state.detectedSignals,
    sequenceShouldStop: async () => state.stopReason,
    setLeadStage: async () => {},
  };
});

vi.mock("@/worker/queue", () => ({ enqueueJob: async () => {} }));
vi.mock("@/activity/emit", () => ({
  emitActivity: async (
    _t: string,
    type: string,
    message: string,
    opts?: { meta?: Record<string, unknown> },
  ) => {
    state.activity.push({ type, message, meta: opts?.meta ?? {} });
  },
}));

import { draftEmailStep } from "@/pipeline/steps/draft-email";

const sig = (key: string, weight = 5) => ({
  key,
  label: key,
  matchedText: "matched text long enough",
  sourceUrl: "https://example.com",
  evidencePhrase: null,
  evidencePhrases: null,
  weight,
  detectedAt: new Date(),
});

const template = (key: string) => ({
  id: `tmpl-${key}`,
  packId: "pack-1",
  tenantId: null,
  key,
  variant: 0,
  subjectTemplate: "About {{school_name}}",
  bodyTemplate: "{{contact_greeting}},\n\nHello from us.\n\n{{sender_signoff}}",
  requiredSlots: [],
  createdAt: new Date(),
});

const ESPORTS_CONFIG = { discoveryHints: {}, crawlPriorityPatterns: [] };
const LANES = [
  { key: "cad_collaboration", label: "CAD", priority: 1, signalKeys: ["cad_or_3d_evidence"] },
];
const SEQ_CONFIG = {
  lanes: LANES,
  sequence: {
    businessDaysOnly: true,
    steps: [
      { step: 1, day: 1, channel: "email", templatePrefix: "seq1" },
      { step: 2, day: 1, channel: "manual", note: "LinkedIn by hand" },
      { step: 3, day: 4, channel: "email", templateKey: "seq3_followup1" },
      { step: 5, day: 7, channel: "email", templatePrefix: "seq5" },
    ],
  },
};

function job(step?: number) {
  return {
    id: "j1",
    tenantId: "t1",
    type: "draft_email",
    payload: { schoolId: "s1", ...(step ? { step } : {}) },
  } as never;
}

function school(over: Record<string, unknown> = {}) {
  return {
    id: "s1",
    name: "Riverside High",
    type: "high_school",
    state: "OH",
    city: "Dayton",
    disqualifiedAt: null,
    isBranch: false,
    parentSchoolId: null,
    ...over,
  };
}

beforeEach(() => {
  state.school = school();
  state.pack = { id: "pack-1", key: "esports-simracing", config: ESPORTS_CONFIG };
  state.tenantSettings = { minLeadScoreToDraft: 30 };
  state.lead = { id: "lead-1", score: 90 };
  state.detectedSignals = [];
  state.stopReason = null;
  state.inserts = [];
  state.activity = [];
  state.queues = new Map<unknown, unknown[][]>([
    // Step>1 paths consume TWO emails selects in order: the no-new-value
    // sent-count, then the one-active-draft check. Step-1 paths consume only
    // the latter; a leftover queue entry is harmless.
    [emails, [[], []]],
    [emailConnections, [[]]],
    [emailTemplates, []],
  ]);
});

describe("esports no-op (pack without lanes/sequence)", () => {
  it("keeps the esports intent split: esports signal → intro_sim_racing", async () => {
    state.detectedSignals = [sig("esports_program")];
    state.queues.get(emailTemplates)!.push([template("intro_sim_racing")]);
    await draftEmailStep(job());
    expect(state.inserts).toHaveLength(1);
    expect(state.inserts[0]).toMatchObject({
      templateId: "tmpl-intro_sim_racing",
      sequenceStep: 1,
      status: "pending_approval",
    });
    expect(state.activity.at(-1)?.meta.template).toBe("intro_sim_racing");
  });

  it("keeps the esports intent split: no esports signal → intro_no_esports_yet", async () => {
    state.queues.get(emailTemplates)!.push([template("intro_no_esports_yet")]);
    await draftEmailStep(job());
    expect(state.inserts[0]).toMatchObject({ templateId: "tmpl-intro_no_esports_yet" });
    expect(state.activity.at(-1)?.meta.template).toBe("intro_no_esports_yet");
  });

  it("still skips company accounts with the same activity reason", async () => {
    state.school = school({ type: "company" });
    state.detectedSignals = [sig("esports_program")];
    await draftEmailStep(job());
    expect(state.inserts).toEqual([]);
    expect(state.activity.at(-1)?.meta.reason).toBe("no_sponsor_template");
  });

  it("a step>1 job for a sequence-less pack skips silently (no follow-up chain)", async () => {
    state.detectedSignals = [sig("esports_program")];
    await draftEmailStep(job(2));
    expect(state.inserts).toEqual([]);
    // No skip-with-template activity either — the step simply has nowhere
    // to route (sequenceShouldStop passed; there is no email step 2).
    expect(state.activity).toEqual([]);
  });
});

describe("sequence pack (config.sequence + config.lanes)", () => {
  beforeEach(() => {
    state.pack = { id: "pack-1", key: "custom", config: SEQ_CONFIG };
  });

  it("step 3 resolves the fixed templateKey and stamps sequenceStep", async () => {
    state.detectedSignals = [sig("cad_or_3d_evidence", 10)];
    state.queues.get(emailTemplates)!.push([template("seq3_followup1")]);
    await draftEmailStep(job(3));
    expect(state.inserts[0]).toMatchObject({
      templateId: "tmpl-seq3_followup1",
      sequenceStep: 3,
    });
    expect(state.activity.at(-1)?.meta.template).toBe("seq3_followup1");
  });

  it("follow-up steps bypass the score gate (sequenceShouldStop governs them)", async () => {
    state.tenantSettings = { minLeadScoreToDraft: 100 };
    state.lead = { id: "lead-1", score: 0 };
    state.detectedSignals = [sig("cad_or_3d_evidence", 10)];
    state.queues.get(emailTemplates)!.push([template("seq3_followup1")]);
    await draftEmailStep(job(3));
    expect(state.inserts).toHaveLength(1);
  });

  it("a stop reason halts the chain before any draft, with an activity trail", async () => {
    state.stopReason = "reply_received";
    await draftEmailStep(job(3));
    expect(state.inserts).toEqual([]);
    expect(state.activity.at(-1)?.meta.stopReason).toBe("reply_received");
  });

  it("step 5 routes templatePrefix through the matched lane", async () => {
    state.detectedSignals = [sig("cad_or_3d_evidence", 10)];
    state.queues.get(emailTemplates)!.push([template("seq5_cad_collaboration")]);
    await draftEmailStep(job(5));
    expect(state.inserts[0]).toMatchObject({
      templateId: "tmpl-seq5_cad_collaboration",
      sequenceStep: 5,
    });
  });

  it("never falls back to a step-1 template when a sequence step cannot resolve", async () => {
    state.detectedSignals = [sig("cad_or_3d_evidence", 10)];
    state.queues.get(emailTemplates)!.push([]); // seq3_followup1 missing
    await draftEmailStep(job(3));
    expect(state.inserts).toEqual([]);
  });

  it("skips a follow-up with no distinct evidence angle left (no new value)", async () => {
    // One distinct angle already consumed by one sent email → step 3 skips.
    state.detectedSignals = [sig("cad_or_3d_evidence", 10)];
    state.queues.set(emails, [[{ n: 1 }], []]);
    await draftEmailStep(job(3));
    expect(state.inserts).toEqual([]);
    expect(state.activity.at(-1)?.meta.stopReason).toBe("no_new_value");
  });

  it("drafts a company account when a lane claims it", async () => {
    state.school = school({ type: "company" });
    state.detectedSignals = [sig("cad_or_3d_evidence", 10)];
    state.queues.get(emailTemplates)!.push([template("seq1_cad_collaboration")]);
    await draftEmailStep(job());
    expect(state.inserts).toHaveLength(1);
    expect(state.inserts[0]).toMatchObject({ templateId: "tmpl-seq1_cad_collaboration" });
    expect(state.activity.at(-1)?.meta.reason).toBeUndefined();
  });
});
