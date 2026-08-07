/** Multi-step outbound sequence over the pack's config.sequence — the
 * Vectary-package 9-step/13-day cadence, expressed as data, executed by
 * deterministic code. Only email-channel steps flow through the drafting
 * pipeline; LinkedIn-channel steps are MANUAL notes surfaced to the seller
 * and never automated. The chain is draft-only by construction: each next
 * step is enqueued ONLY after the previous email actually sent, and with
 * SENDING_ENABLED off nothing ever sends, so bundles stay in the spec's
 * human_approved_drafts_only launch mode. */

export interface SequenceStepDef {
  step: number;
  day: number;
  channel: "email" | "manual";
  templateKey?: string;
  /** For lane-routed steps: template is `${templatePrefix}_${lane.key}`. */
  templatePrefix?: string;
  note?: string;
  job?: string;
}

export interface SequenceDef {
  name?: string;
  businessDaysOnly?: boolean;
  steps?: SequenceStepDef[];
  stopConditions?: string[];
}

export function packSequence(packConfig: unknown): SequenceDef | null {
  const seq = (packConfig as { sequence?: SequenceDef } | null)?.sequence;
  return seq?.steps?.length ? seq : null;
}

export function sequenceStepDef(
  seq: SequenceDef,
  step: number,
): SequenceStepDef | null {
  return seq.steps?.find((s) => s.step === step) ?? null;
}

/** The next email-channel step after `currentStep`, with the manual steps
 * passed over on the way (so callers can surface them as tasks). */
export function nextEmailStep(
  seq: SequenceDef,
  currentStep: number,
): { next: SequenceStepDef; manualBetween: SequenceStepDef[] } | null {
  const ordered = [...(seq.steps ?? [])].sort((a, b) => a.step - b.step);
  const manualBetween: SequenceStepDef[] = [];
  for (const s of ordered) {
    if (s.step <= currentStep) continue;
    if (s.channel === "email") return { next: s, manualBetween };
    manualBetween.push(s);
  }
  return null;
}

const MS_PER_DAY = 1000 * 60 * 60 * 24;

/** When the next step's draft job should run: day-offset from the just-sent
 * step, rolled forward off weekends when the sequence is business-days-only.
 * (Timezone-precision business-hours windows are a send-time concern the
 * daily cap + approval flow already bound; the roll-forward keeps cadence
 * commitments honest.) */
export function nextStepRunAfter(
  sentAt: Date,
  currentDay: number,
  nextDay: number,
  businessDaysOnly = true,
): Date {
  const offsetDays = Math.max(1, nextDay - currentDay);
  const when = new Date(sentAt.getTime() + offsetDays * MS_PER_DAY);
  if (businessDaysOnly) {
    // 6 = Saturday, 0 = Sunday → roll to Monday.
    if (when.getDay() === 6) return new Date(when.getTime() + 2 * MS_PER_DAY);
    if (when.getDay() === 0) return new Date(when.getTime() + 1 * MS_PER_DAY);
  }
  return when;
}
