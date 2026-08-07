/** The 13-day sequence expressed as pack data — step resolution, next-email
 * lookup (manual LinkedIn steps passed over as notes, never automated), and
 * the business-day scheduler. The fixture mirrors the reference customer
 * cadence: emails on days 1/4/7/10/13, manual steps on 1/4/7/10. Ported from
 * findthem (which pins the shipped pursenda-vectary pack); adapted to an
 * inline fixture because this repo does not ship that pack. */
import { describe, expect, it } from "vitest";
import {
  nextEmailStep,
  nextStepRunAfter,
  packSequence,
  sequenceStepDef,
  type SequenceDef,
} from "@/pipeline/sequence";

const SEQUENCE: SequenceDef = {
  name: "13-day research-led multichannel (draft-only)",
  businessDaysOnly: true,
  steps: [
    { step: 1, day: 1, channel: "email", templatePrefix: "seq1" },
    { step: 2, day: 1, channel: "manual", note: "LinkedIn: verify role and context by hand." },
    { step: 3, day: 4, channel: "email", templateKey: "seq3_followup1" },
    { step: 4, day: 4, channel: "manual", note: "LinkedIn: optional non-promotional connection note." },
    { step: 5, day: 7, channel: "email", templatePrefix: "seq5" },
    { step: 6, day: 7, channel: "manual", note: "LinkedIn: translate the open question by hand." },
    { step: 7, day: 10, channel: "email", templateKey: "seq7_followup2" },
    { step: 8, day: 10, channel: "manual", note: "LinkedIn: reverify professional context by hand." },
    { step: 9, day: 13, channel: "email", templateKey: "seq9_close_loop" },
  ],
  stopConditions: ["reply_on_any_channel", "unsubscribe_or_opt_out"],
};

const seq = packSequence({ sequence: SEQUENCE })!;

describe("packSequence", () => {
  it("loads the nine steps from a sequence-bearing config", () => {
    expect(seq).not.toBeNull();
    expect(seq.steps).toHaveLength(9);
  });

  it("returns null for packs without a sequence (the live esports pack)", () => {
    expect(packSequence({})).toBeNull();
    expect(packSequence(null)).toBeNull();
    expect(packSequence({ discoveryHints: {}, crawlPriorityPatterns: [] })).toBeNull();
  });

  it("email steps are 1/4/7/10/13 by day; LinkedIn steps are manual channel", () => {
    const emailDays = seq.steps!.filter((s) => s.channel === "email").map((s) => s.day);
    expect(emailDays).toEqual([1, 4, 7, 10, 13]);
    const manual = seq.steps!.filter((s) => s.channel === "manual");
    expect(manual).toHaveLength(4);
    for (const m of manual) {
      expect(m.note).toContain("LinkedIn");
      expect(m.templateKey).toBeUndefined();
      expect(m.templatePrefix).toBeUndefined();
    }
  });
});

describe("nextEmailStep", () => {
  it("walks 1 → 3 → 5 → 7 → 9, collecting the manual steps between", () => {
    const s3 = nextEmailStep(seq, 1)!;
    expect(s3.next.step).toBe(3);
    expect(s3.manualBetween.map((m) => m.step)).toEqual([2]);

    const s5 = nextEmailStep(seq, 3)!;
    expect(s5.next.step).toBe(5);
    expect(s5.manualBetween.map((m) => m.step)).toEqual([4]);

    const s9 = nextEmailStep(seq, 7)!;
    expect(s9.next.step).toBe(9);
    expect(s9.manualBetween.map((m) => m.step)).toEqual([8]);
  });

  it("ends after the close-loop step", () => {
    expect(nextEmailStep(seq, 9)).toBeNull();
  });

  it("step 5 routes by lane prefix; steps 3/7/9 by fixed key", () => {
    expect(sequenceStepDef(seq, 5)?.templatePrefix).toBe("seq5");
    expect(sequenceStepDef(seq, 3)?.templateKey).toBe("seq3_followup1");
    expect(sequenceStepDef(seq, 7)?.templateKey).toBe("seq7_followup2");
    expect(sequenceStepDef(seq, 9)?.templateKey).toBe("seq9_close_loop");
  });
});

describe("nextStepRunAfter", () => {
  // 2026-08-04 is a Tuesday.
  const tue = new Date("2026-08-04T15:00:00.000Z");

  it("schedules the day offset between sequence days", () => {
    const when = nextStepRunAfter(tue, 1, 4); // +3 days → Friday
    expect(when.toISOString()).toBe("2026-08-07T15:00:00.000Z");
  });

  it("rolls a Saturday landing forward to Monday", () => {
    const thu = new Date("2026-08-06T15:00:00.000Z");
    const when = nextStepRunAfter(thu, 1, 3); // +2 → Saturday → Monday
    expect(when.getDay()).toBe(1);
    expect(when.toISOString()).toBe("2026-08-10T15:00:00.000Z");
  });

  it("rolls a Sunday landing forward to Monday", () => {
    const fri = new Date("2026-08-07T15:00:00.000Z");
    const when = nextStepRunAfter(fri, 1, 3); // +2 → Sunday → Monday
    expect(when.getDay()).toBe(1);
  });

  it("keeps weekend landings when businessDaysOnly is off", () => {
    const thu = new Date("2026-08-06T15:00:00.000Z");
    const when = nextStepRunAfter(thu, 1, 3, false);
    expect(when.getDay()).toBe(6);
  });

  it("never schedules in the past even for weird day inputs", () => {
    const when = nextStepRunAfter(tue, 10, 10);
    expect(when.getTime()).toBeGreaterThan(tue.getTime());
  });
});
