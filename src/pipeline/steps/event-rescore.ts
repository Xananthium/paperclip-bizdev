/** Nightly event rescore — a self-rescheduling chain, same shape as
 * `protection_sweep` (which documents the slot/failure landmines reused
 * here). Event-sponsorship demand hits are DERIVED at score time and decay
 * through the event date, but `leads.score` is materialized — without a
 * scheduled rescore, an account whose sponsored event has passed keeps its
 * stale score forever. Each night, every account with a sponsor link to an
 * event that is upcoming or recently ended gets rescored.
 *
 * Bootstrap the first link with scripts/dev/start-event-rescore.ts. */
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { eventSponsors, raceEvents, tenants } from "@/db/schema";
import { enqueueJob, type Job } from "@/worker/queue";
import { scoreSchool } from "@/scoring/engine";
import { persistScore } from "@/scoring/persist";
import { needsEventRescore } from "@/scoring/event-rescore-selectors";
import { ensureLead } from "./shared";
import { localDateString, nextDailyRun, resolveTimeZone } from "./daily-discovery";

/** Retries on the SAME calendar night. Kept low deliberately, same
 * reasoning as the other nightly chains: tomorrow's run happens regardless. */
const SWEEP_MAX_ATTEMPTS = 2;

/** Bounded cost per night. Distinct accounts, not links. */
export const RESCORE_BATCH_CAP = 200;

/** ⚠️ jobs_dedupe_ux is unique on dedupe_key ALONE — it is NOT scoped by
 * tenant. The tenant id in the middle of the key is what stops one tenant's
 * sweep from swallowing every other tenant's job for that night. */
export function eventRescoreDedupeKey(tenantId: string, slot: Date, timeZone: string): string {
  return `event-rescore:${tenantId}:${localDateString(slot, timeZone)}`;
}

/** Enqueue one link of the chain. Safe to call repeatedly for the same
 * slot: enqueueJob uses onConflictDoNothing, so a duplicate is a no-op. */
export async function enqueueEventRescore(
  tenantId: string,
  slot: Date,
  timeZone: string,
): Promise<void> {
  await enqueueJob(
    tenantId,
    "event_rescore",
    // Slot carried in the payload, not read off the clock, so every attempt
    // computes the SAME next slot — see the rescheduling note below.
    { slot: slot.toISOString() },
    {
      dedupeKey: eventRescoreDedupeKey(tenantId, slot, timeZone),
      runAfter: slot,
      maxAttempts: SWEEP_MAX_ATTEMPTS,
    },
  );
}

async function sweep(tenantId: string): Promise<void> {
  const now = new Date();

  const rows = await db
    .select({
      schoolId: eventSponsors.schoolId,
      eventDate: raceEvents.eventDate,
      endDate: raceEvents.endDate,
    })
    .from(eventSponsors)
    .innerJoin(raceEvents, eq(eventSponsors.eventId, raceEvents.id))
    .where(eq(eventSponsors.tenantId, tenantId));

  const due = new Set<string>();
  for (const row of rows) {
    if (needsEventRescore({ eventDate: row.eventDate, endDate: row.endDate }, now)) {
      due.add(row.schoolId);
    }
  }

  const candidates = [...due];
  const batch = candidates.slice(0, RESCORE_BATCH_CAP);
  if (candidates.length > batch.length) {
    console.log(
      `[event_rescore] tenant ${tenantId}: capped at ${RESCORE_BATCH_CAP} of ${candidates.length} due accounts (rest picked up tomorrow)`,
    );
  }

  let rescored = 0;
  let unchanged = 0;
  for (const schoolId of batch) {
    const lead = await ensureLead(tenantId, schoolId);
    const explanation = await scoreSchool(tenantId, schoolId);
    // Persist only when the number actually moved — otherwise the nightly
    // sweep lands a no-op score_snapshots row for every active sponsor
    // account, forever. Trade-off: snapshot history records changes only.
    const changed =
      Math.round(explanation.score) !== lead.score ||
      explanation.tier !== lead.scoreTier ||
      lead.scoreBreakdown == null;
    if (changed) {
      await persistScore(tenantId, lead.id, explanation);
      rescored += 1;
    } else {
      unchanged += 1;
    }
  }

  console.log(
    `[event_rescore] tenant ${tenantId}: ${candidates.length} candidate(s), ${rescored} rescored, ${unchanged} unchanged`,
  );
}

/** FAILURE PATH — identical reasoning to protectionSweepStep's note.
 * Tomorrow's link is enqueued whether tonight's sweep succeeded or not, and
 * the original error is rethrown so the worker still records the failure —
 * otherwise a single bad night would silently end the chain. The
 * payload-anchored slot (not the wall clock) makes retries across midnight
 * collapse onto the same successor row instead of forking a second chain. */
export async function eventRescoreStep(job: Job): Promise<void> {
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, job.tenantId));
  const timeZone = resolveTimeZone(tenant?.settings?.timezone);

  const anchor =
    typeof job.payload.slot === "string" ? new Date(job.payload.slot) : (job.runAfter ?? new Date());
  let nextSlot = nextDailyRun(anchor, timeZone);
  // A --now bootstrap before 06:00 local leaves this run holding TODAY's
  // dedupe key while the computed successor ALSO lands today — the successor
  // must never reuse this run's own key, or onConflictDoNothing silently
  // drops it and the chain ends on day one.
  if (job.dedupeKey && eventRescoreDedupeKey(job.tenantId, nextSlot, timeZone) === job.dedupeKey) {
    nextSlot = nextDailyRun(nextSlot, timeZone);
  }

  let failure: unknown;
  try {
    await sweep(job.tenantId);
  } catch (err) {
    failure = err;
    console.error(`[event_rescore] sweep failed for tenant ${job.tenantId}:`, err);
  }

  try {
    await enqueueEventRescore(job.tenantId, nextSlot, timeZone);
    console.log(
      `[event_rescore] next run ${nextSlot.toISOString()} (${localDateString(nextSlot, timeZone)} ${timeZone})`,
    );
  } catch (err) {
    console.error("[event_rescore] FAILED TO SCHEDULE NEXT RUN — chain is broken:", err);
    if (!failure) failure = err;
  }

  if (failure) throw failure;
}
