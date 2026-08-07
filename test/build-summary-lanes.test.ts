/** build-summary lane matching: a lane-bearing pack's summary states the
 * matched lane's hypothesis/reasonsWrong/unknowns (with {{client_name}}
 * filled), while a lane-less pack — the live esports one — keeps today's
 * hardcoded esports summary content byte-for-byte, with no Lane line. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  packConfig: {} as Record<string, unknown>,
  detectedSignals: [] as Record<string, unknown>[],
  updates: [] as Record<string, unknown>[],
}));

vi.mock("@/db/client", () => ({
  db: {
    select: () => ({ from: () => ({ where: async () => [] }) }),
    update: () => ({
      set: (v: Record<string, unknown>) => {
        state.updates.push(v);
        return { where: async () => undefined };
      },
    }),
  },
}));

vi.mock("@/pipeline/steps/shared", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/pipeline/steps/shared")>();
  return {
    ...orig, // real packLanes + matchLane
    getSchool: async () => ({
      id: "s1",
      name: "Vertex Freight Co.",
      type: "company",
      state: "TX",
    }),
    getTenant: async () => ({ id: "t1", name: "T", settings: {}, branding: {} }),
    getPack: async () => ({ id: "pack-1", key: "k", config: state.packConfig }),
    ensureLead: async () => ({ id: "lead-1", score: 55 }),
    getDetectedSignals: async () => state.detectedSignals,
    sendableContact: async () => null, // stop before the draft enqueue
  };
});

vi.mock("@/worker/queue", () => ({ enqueueJob: async () => {} }));
vi.mock("@/activity/emit", () => ({ emitActivity: async () => {} }));

import { buildSummaryStep } from "@/pipeline/steps/build-summary";

const job = { id: "j1", tenantId: "t1", type: "build_summary", payload: { schoolId: "s1" } } as never;

const sig = (key: string, weight = 5) => ({
  key,
  label: key.replaceAll("_", " "),
  matchedText: "x",
  sourceUrl: "https://example.com",
  evidencePhrase: null,
  evidencePhrases: null,
  weight,
  detectedAt: new Date(),
});

beforeEach(() => {
  state.packConfig = {};
  state.detectedSignals = [];
  state.updates = [];
});

function summary(): string {
  const row = state.updates.find((u) => typeof u.summary === "string");
  return (row?.summary as string) ?? "";
}

describe("lane-bearing pack", () => {
  beforeEach(() => {
    state.packConfig = {
      lanes: [
        {
          key: "cad_collaboration",
          label: "CAD-to-web collaboration",
          priority: 1,
          signalKeys: ["cad_or_3d_evidence"],
          hypothesis: "Because {{client_name}} ships CAD-heavy products, context may be lost in screenshots",
          reasonsWrong: "{{client_name}} may already share CAD natively.",
          unknowns: "Who owns design tooling.",
        },
      ],
    };
  });

  it("states the matched lane's hypothesis, reasonsWrong, and unknowns", async () => {
    state.detectedSignals = [sig("cad_or_3d_evidence", 10)];
    await buildSummaryStep(job);
    const s = summary();
    expect(s).toContain("Lane: CAD-to-web collaboration.");
    expect(s).toContain("Because Vertex Freight Co. ships CAD-heavy products");
    expect(s).toContain("this is an inference, not a stated priority");
    expect(s).toContain("Vertex Freight Co. may already share CAD natively.");
    expect(s).toContain("Critical unknowns: Who owns design tooling.");
  });

  it("falls back to the legacy content when no signal matches a lane", async () => {
    state.detectedSignals = [sig("esports_program", 10)];
    await buildSummaryStep(job);
    expect(summary()).not.toContain("Lane:");
    expect(summary()).toContain("runs an esports program but shows no sim-racing yet");
  });
});

describe("lane-less pack — the esports no-op", () => {
  it("keeps today's esports summary content and adds no Lane line", async () => {
    state.detectedSignals = [sig("esports_program", 10)];
    await buildSummaryStep(job);
    const s = summary();
    expect(s).not.toContain("Lane:");
    expect(s).toContain("runs an esports program but shows no sim-racing yet");
    expect(s).toContain(
      "Critical unknowns: Who owns the esports/activities budget; whether program expansion is a current priority.",
    );
  });

  it("keeps the no-signal wording too", async () => {
    await buildSummaryStep(job);
    expect(summary()).toContain("shows no esports or sim-racing signal yet");
  });
});
