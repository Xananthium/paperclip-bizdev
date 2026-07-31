/** Nightly protection sweep — a self-rescheduling chain, same shape as
 * `daily_discovery` (see src/pipeline/steps/daily-discovery.ts, which owns
 * the timezone/slot arithmetic reused here rather than reimplemented). One
 * run per tenant per night resolves two kinds of stale `protected_accounts`
 * rows:
 *
 *   - a `pending_review` row whose 5-business-day review window has elapsed
 *     is DEEMED accepted — see the code comment at the accept branch below
 *     for why nobody is recorded as the decider, and
 *   - an `accepted` row whose protection window has elapsed is expired,
 *     freeing the (tenant, school) pair for a fresh registration.
 *
 * Bootstrap the first link with scripts/dev/start-protection-sweep.ts. */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { protectedAccounts, tenants } from "@/db/schema";
import { enqueueJob, type Job } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";
import { isDueForAutoAccept, isDueForExpiry } from "@/deals/protection-sweep-selectors";
import { localDateString, nextDailyRun, resolveTimeZone } from "@/pipeline/steps/daily-discovery";

/** Retries on the SAME calendar night. Kept low deliberately, same reasoning
 * as DAILY_MAX_ATTEMPTS in daily-discovery.ts: the chain already re-runs
 * tomorrow regardless of outcome, so exhaustive retries buy little. */
const SWEEP_MAX_ATTEMPTS = 2;

/** ⚠️ jobs_dedupe_ux is unique on dedupe_key ALONE — it is NOT scoped by
 * tenant. The tenant id in the middle of the key is what stops one tenant's
 * sweep from silently swallowing every other tenant's job for that night —
 * see the identical landmine documented on dailyDedupeKey. */
export function protectionSweepDedupeKey(tenantId: string, slot: Date, timeZone: string): string {
  return `protection-sweep:${tenantId}:${localDateString(slot, timeZone)}`;
}

/** Enqueue one link of the chain. Safe to call repeatedly for the same
 * slot: enqueueJob uses onConflictDoNothing, so a duplicate is a no-op. */
export async function enqueueProtectionSweep(
  tenantId: string,
  slot: Date,
  timeZone: string,
  payload: Record<string, unknown> = {},
): Promise<void> {
  await enqueueJob(
    tenantId,
    "protection_sweep",
    // The slot is carried in the payload rather than read off the clock so
    // every attempt of this job computes the SAME next slot — see the
    // rescheduling note on protectionSweepStep below.
    { ...payload, slot: slot.toISOString() },
    {
      dedupeKey: protectionSweepDedupeKey(tenantId, slot, timeZone),
      runAfter: slot,
      maxAttempts: SWEEP_MAX_ATTEMPTS,
    },
  );
}

async function sweep(tenantId: string): Promise<void> {
  const now = new Date();

  const rows = await db
    .select()
    .from(protectedAccounts)
    .where(
      and(
        eq(protectedAccounts.tenantId, tenantId),
        inArray(protectedAccounts.status, ["pending_review", "accepted"]),
      ),
    );

  for (const row of rows) {
    if (isDueForAutoAccept(row, now)) {
      await db
        .update(protectedAccounts)
        .set({
          status: "accepted",
          decidedAt: now,
          // decidedByUserId intentionally left null — deemed accepted, no
          // decision within 5 business days.
          updatedAt: now,
        })
        .where(eq(protectedAccounts.id, row.id));

      await emitActivity(
        tenantId,
        "protection_accepted",
        "Registration deemed accepted — no manager decision within the 5-business-day review window.",
        { schoolId: row.schoolId, meta: { registrationId: row.id, deemed: true } },
      );
    } else if (isDueForExpiry(row, now)) {
      await db
        .update(protectedAccounts)
        .set({ status: "expired", updatedAt: now })
        .where(eq(protectedAccounts.id, row.id));

      await emitActivity(
        tenantId,
        "protection_expired",
        "Protection window has expired.",
        { schoolId: row.schoolId, meta: { registrationId: row.id } },
      );
    }
  }

  console.log(`[protection_sweep] tenant ${tenantId}: evaluated ${rows.length} active registration(s)`);
}

/** FAILURE PATH — identical reasoning to dailyDiscoveryStep's note in
 * daily-discovery.ts. Tomorrow's link is enqueued whether this run's sweep
 * succeeded or not, and the original error is rethrown afterward so the
 * worker still records the failure — otherwise a single bad night would
 * silently end the chain with nothing but one `failed` job row to show for
 * it. The payload-anchored slot (not the wall clock) is what makes retries
 * across midnight collapse onto the same successor row instead of forking a
 * second chain, exactly as documented there. */
export async function protectionSweepStep(job: Job): Promise<void> {
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, job.tenantId));
  const timeZone = resolveTimeZone(tenant?.settings?.timezone);

  const anchor =
    typeof job.payload.slot === "string" ? new Date(job.payload.slot) : (job.runAfter ?? new Date());
  let nextSlot = nextDailyRun(anchor, timeZone);
  // A --now bootstrap before 06:00 local leaves this run holding TODAY's
  // dedupe key while the computed successor ALSO lands today — the successor
  // must never reuse this run's own key, or onConflictDoNothing silently
  // drops it and the chain ends on day one. (Found live by event_rescore,
  // whose first --now bootstrap at 04:59 local did exactly this.)
  if (job.dedupeKey && protectionSweepDedupeKey(job.tenantId, nextSlot, timeZone) === job.dedupeKey) {
    nextSlot = nextDailyRun(nextSlot, timeZone);
  }

  let failure: unknown;
  try {
    await sweep(job.tenantId);
  } catch (err) {
    failure = err;
    console.error(`[protection_sweep] sweep failed for tenant ${job.tenantId}:`, err);
  }

  try {
    await enqueueProtectionSweep(job.tenantId, nextSlot, timeZone);
    console.log(
      `[protection_sweep] next run ${nextSlot.toISOString()} (${localDateString(nextSlot, timeZone)} ${timeZone})`,
    );
  } catch (err) {
    console.error("[protection_sweep] FAILED TO SCHEDULE NEXT RUN — chain is broken:", err);
    if (!failure) failure = err;
  }

  if (failure) throw failure;
}
