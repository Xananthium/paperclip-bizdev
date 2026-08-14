/** Nightly Insights rollup — a self-rescheduling per-tenant chain, same
 * shape as protection_sweep (which documents the slot/dedupe mechanics).
 * Runs at ~00:30 tenant-local and:
 *
 *   1. recomputes the trailing 35 local days of insights_email_daily
 *      idempotently (delete range + reinsert), so late replies/opens and
 *      timezone changes self-heal;
 *   2. upserts today's insights_pipeline_daily + insights_funnel_daily
 *      snapshot rows — the ONLY history snapshot metrics ever get;
 *   3. prunes expired insight_export_jobs CSV payloads.
 *
 * Chain links exist only for tenants with the `insights` feature; the
 * worker re-checks at boot (ensureInsightsChains) so flipping the flag on
 * starts the chain within one restart, and a flag turned off simply stops
 * enqueuing successors after the next run. */
import { and, eq, isNotNull, lt, sql as dsql } from "drizzle-orm";
import { db } from "@/db/client";
import {
  tenants,
  insightsEmailDaily,
  insightsPipelineDaily,
  insightsFunnelDaily,
  insightExportJobs,
} from "@/db/schema";
import { enqueueJob, type Job } from "@/worker/queue";
import { insightsEnabled } from "@/entitlements";
import { normalizeThreshold } from "@/scoring/threshold";
import { localDateString, localMidnightUtc, resolveTimeZone } from "@/insights/time";

const ROLLUP_MAX_ATTEMPTS = 2;
/** Trailing recompute window (days). Wide enough that late opens/replies
 * and a timezone change converge; narrow enough to stay cheap. */
const RECOMPUTE_DAYS = 35;
/** Local wall-clock run time. 00:30 — after midnight so "yesterday" is
 * complete, clear of the 02:00 DST window. */
const RUN_HOUR = 0;
const RUN_MINUTE = 30;

function runInstant(year: number, month: number, day: number, timeZone: string): Date {
  const midnight = localMidnightUtc(year, month, day, timeZone);
  return new Date(midnight.getTime() + (RUN_HOUR * 60 + RUN_MINUTE) * 60_000);
}

/** The next 00:30 local strictly after `anchor`. */
export function nextRollupRun(anchor: Date, timeZone: string): Date {
  const [y, m, d] = localDateString(anchor, timeZone).split("-").map(Number);
  const today = runInstant(y, m, d, timeZone);
  if (today.getTime() > anchor.getTime()) return today;
  return runInstant(y, m, d + 1, timeZone);
}

/** ⚠️ jobs_dedupe_ux is unique on dedupe_key ALONE — tenant id embedded,
 * same landmine as dailyDedupeKey. */
export function rollupDedupeKey(tenantId: string, slot: Date, timeZone: string): string {
  return `insights-rollup:${tenantId}:${localDateString(slot, timeZone)}`;
}

export async function enqueueInsightsRollup(
  tenantId: string,
  slot: Date,
  timeZone: string,
): Promise<void> {
  await enqueueJob(
    tenantId,
    "insights_rollup",
    { slot: slot.toISOString() },
    {
      dedupeKey: rollupDedupeKey(tenantId, slot, timeZone),
      runAfter: slot,
      maxAttempts: ROLLUP_MAX_ATTEMPTS,
    },
  );
}

/** Boot hook: one pending rollup link AND one dispatch link per
 * insights-enabled tenant. Idempotent — enqueueJob's dedupe swallows
 * duplicates. */
export async function ensureInsightsChains(): Promise<void> {
  // Lazy import avoids a circular module edge (dispatch imports run/csv).
  const { enqueueInsightsDispatch } = await import("./insights-dispatch");
  const rows = await db.select().from(tenants);
  for (const tenant of rows) {
    if (!insightsEnabled(tenant.settings)) continue;
    const timeZone = resolveTimeZone(tenant.settings?.timezone);
    const slot = nextRollupRun(new Date(), timeZone);
    await enqueueInsightsRollup(tenant.id, slot, timeZone);
    await enqueueInsightsDispatch(tenant.id, new Date(Date.now() + 60_000));
    console.log(`[insights_rollup] chains ensured for tenant ${tenant.slug} @ ${slot.toISOString()}`);
  }
}

async function recomputeEmailDaily(tenantId: string, timeZone: string, now: Date): Promise<void> {
  const cutoffDate = localDateString(new Date(now.getTime() - RECOMPUTE_DAYS * 86_400_000), timeZone);
  const [cy, cm, cd] = cutoffDate.split("-").map(Number);
  const cutoffInstant = localMidnightUtc(cy, cm, cd, timeZone).toISOString();

  await db.transaction(async (tx) => {
    await tx
      .delete(insightsEmailDaily)
      .where(and(eq(insightsEmailDaily.tenantId, tenantId), dsql`${insightsEmailDaily.day} >= ${cutoffDate}`));

    /* Send-day cohort columns from emails. */
    await tx.execute(dsql`
      insert into ${insightsEmailDaily}
        (tenant_id, day, timezone, sends, first_touches, unique_contacts, unique_accounts,
         opens, replies, positive_replies, opt_outs)
      select
        e.tenant_id,
        date_trunc('day', e.sent_at at time zone ${timeZone})::date::text as day,
        ${timeZone},
        count(*)::int,
        (count(distinct e.contact_id) filter (where e.sequence_step = 1))::int,
        count(distinct e.contact_id)::int,
        count(distinct l.school_id)::int,
        (count(*) filter (where e.opened_at is not null))::int,
        (count(distinct e.contact_id) filter (where e.replied_at is not null))::int,
        (count(distinct e.contact_id) filter (where e.reply_sentiment = 'positive'))::int,
        (count(distinct e.contact_id) filter (where e.reply_sentiment = 'opt_out'))::int
      from emails e
      join leads l on l.id = e.lead_id
      where e.tenant_id = ${tenantId}
        and e.status = 'sent'
        and e.sent_at >= ${cutoffInstant}
      group by e.tenant_id, 2
    `);

    /* Event-day columns: bounces (email_events) and suppression adds. */
    await tx.execute(dsql`
      insert into ${insightsEmailDaily} (tenant_id, day, timezone, bounces)
      select em.tenant_id,
             date_trunc('day', ev.occurred_at at time zone ${timeZone})::date::text as day,
             ${timeZone},
             count(*)::int
      from email_events ev
      join emails em on em.id = ev.email_id
      where em.tenant_id = ${tenantId}
        and ev.type = 'bounce'
        and ev.occurred_at >= ${cutoffInstant}
      group by em.tenant_id, 2
      on conflict (tenant_id, day)
      do update set bounces = excluded.bounces, updated_at = now()
    `);
    await tx.execute(dsql`
      insert into ${insightsEmailDaily} (tenant_id, day, timezone, suppression_adds)
      select s.tenant_id,
             date_trunc('day', s.created_at at time zone ${timeZone})::date::text as day,
             ${timeZone},
             count(*)::int
      from suppressions s
      where s.tenant_id = ${tenantId}
        and s.created_at >= ${cutoffInstant}
      group by s.tenant_id, 2
      on conflict (tenant_id, day)
      do update set suppression_adds = excluded.suppression_adds, updated_at = now()
    `);
  });
}

async function snapshotToday(tenantId: string, timeZone: string, now: Date): Promise<void> {
  const day = localDateString(now, timeZone);
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId));
  const minScore = normalizeThreshold(tenant?.settings?.minLeadScoreToDraft);

  await db.execute(dsql`
    insert into ${insightsPipelineDaily} (tenant_id, day, timezone, stage, open_count, open_value_cents)
    select d.tenant_id, ${day}, ${timeZone}, d.stage, count(*)::int, coalesce(sum(d.deal_value_cents), 0)::int
    from deals d
    where d.tenant_id = ${tenantId} and d.stage not in ('closed_won', 'closed_lost')
    group by d.tenant_id, d.stage
    on conflict (tenant_id, day, stage)
    do update set open_count = excluded.open_count,
                  open_value_cents = excluded.open_value_cents,
                  updated_at = now()
  `);

  await db.execute(dsql`
    insert into ${insightsFunnelDaily}
      (tenant_id, day, timezone, lead_count, qualified_leads, eligible_leads, avg_score, active_accounts)
    select l.tenant_id, ${day}, ${timeZone},
           count(*)::int,
           (count(*) filter (where l.eligible and l.score >= ${minScore}))::int,
           (count(*) filter (where l.eligible))::int,
           round(avg(l.score)::numeric, 2),
           (select count(*)::int from schools s where s.tenant_id = ${tenantId} and s.disqualified_at is null)
    from leads l
    where l.tenant_id = ${tenantId}
    group by l.tenant_id
    on conflict (tenant_id, day)
    do update set lead_count = excluded.lead_count,
                  qualified_leads = excluded.qualified_leads,
                  eligible_leads = excluded.eligible_leads,
                  avg_score = excluded.avg_score,
                  active_accounts = excluded.active_accounts,
                  updated_at = now()
  `);
}

async function pruneExpiredExports(tenantId: string, now: Date): Promise<number> {
  const rows = await db
    .update(insightExportJobs)
    .set({ csvBytes: null })
    .where(
      and(
        eq(insightExportJobs.tenantId, tenantId),
        isNotNull(insightExportJobs.csvBytes),
        lt(insightExportJobs.expiresAt, now),
      ),
    )
    .returning({ id: insightExportJobs.id });
  return rows.length;
}

/** FAILURE PATH — identical to protectionSweepStep: the successor link is
 * enqueued whether tonight's work succeeded or not, then the original error
 * rethrows so the failure is still recorded. */
export async function insightsRollupStep(job: Job): Promise<void> {
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, job.tenantId));
  const timeZone = resolveTimeZone(tenant?.settings?.timezone);
  const now = new Date();

  const anchor =
    typeof job.payload.slot === "string" ? new Date(job.payload.slot) : (job.runAfter ?? now);
  let nextSlot = nextRollupRun(anchor, timeZone);
  if (job.dedupeKey && rollupDedupeKey(job.tenantId, nextSlot, timeZone) === job.dedupeKey) {
    nextSlot = nextRollupRun(nextSlot, timeZone);
  }

  let failure: unknown;
  try {
    if (tenant && insightsEnabled(tenant.settings)) {
      await recomputeEmailDaily(job.tenantId, timeZone, now);
      await snapshotToday(job.tenantId, timeZone, now);
      const pruned = await pruneExpiredExports(job.tenantId, now);
      console.log(
        `[insights_rollup] tenant ${job.tenantId}: recomputed ${RECOMPUTE_DAYS}d, snapshotted, pruned ${pruned} export(s)`,
      );
    } else {
      console.log(`[insights_rollup] tenant ${job.tenantId}: feature off — chain ends here`);
      return; // no successor: flag off stops the chain
    }
  } catch (err) {
    failure = err;
    console.error(`[insights_rollup] failed for tenant ${job.tenantId}:`, err);
  }

  try {
    await enqueueInsightsRollup(job.tenantId, nextSlot, timeZone);
  } catch (err) {
    console.error("[insights_rollup] FAILED TO SCHEDULE NEXT RUN — chain is broken:", err);
    if (!failure) failure = err;
  }
  if (failure) throw failure;
}
