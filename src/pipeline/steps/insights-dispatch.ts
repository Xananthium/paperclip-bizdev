/** Insights dispatch — one per-tenant self-rescheduling chain (job type
 * insights_schedule_dispatch, every 15 minutes) that handles BOTH delivery
 * duties, halving the chain machinery:
 *
 *   1. due schedules (next_run_at <= now): materialize an export for the
 *      target report, emit an insight_report_ready activity event with the
 *      download link, send the link-only email (SENDING_ENABLED-gated),
 *      advance next_run_at with wall-clock math;
 *   2. due alerts (evaluated at most hourly): run the alert's single-value
 *      spec, apply the pure breach/cooldown rules, and on trigger stamp the
 *      row, audit, emit insight_alert_triggered, notify.
 *
 * The chain only exists for insights-enabled tenants and ends itself when
 * the flag turns off (same convention as insights_rollup). */
import { and, eq, lte } from "drizzle-orm";
import { db } from "@/db/client";
import {
  tenants,
  insightSchedules,
  insightAlerts,
  insightExportJobs,
  reportDefinitions,
  reportVersions,
} from "@/db/schema";
import { enqueueJob, type Job } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";
import { emitAudit } from "@/audit/emit";
import { insightsEnabled } from "@/entitlements";
import { runReport } from "@/insights/run";
import { envelopeToCsv } from "@/insights/csv";
import { metricAlertable } from "@/insights/validate";
import { shouldTrigger } from "@/insights/alerts";
import { nextScheduleRun, resolveTimeZone } from "@/insights/time";
import { sendInsightsNotice } from "@/insights/notify";
import { formatMetricValue } from "@/insights/format";

const DISPATCH_INTERVAL_MS = 15 * 60_000;
const ALERT_MIN_INTERVAL_MS = 55 * 60_000; // evaluated at most ~hourly
const EXPORT_TTL_MS = 7 * 24 * 3_600_000;

/** Quarter-hour slot key — tenant embedded (jobs_dedupe_ux is global). */
export function dispatchDedupeKey(tenantId: string, slot: Date): string {
  return `insights-dispatch:${tenantId}:${slot.toISOString().slice(0, 16)}`;
}

export async function enqueueInsightsDispatch(tenantId: string, slot: Date): Promise<void> {
  await enqueueJob(
    tenantId,
    "insights_schedule_dispatch",
    { slot: slot.toISOString() },
    { dedupeKey: dispatchDedupeKey(tenantId, slot), runAfter: slot, maxAttempts: 2 },
  );
}

async function materializeScheduleExport(
  tenantId: string,
  reportId: string,
): Promise<{ exportId: string; rowCount: number } | null> {
  const [report] = await db
    .select()
    .from(reportDefinitions)
    .where(and(eq(reportDefinitions.id, reportId), eq(reportDefinitions.tenantId, tenantId)));
  if (!report?.currentVersionId) return null;
  const [version] = await db
    .select()
    .from(reportVersions)
    .where(eq(reportVersions.id, report.currentVersionId));
  if (!version) return null;

  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId));
  const envelope = await runReport(version.spec, {
    tenantId,
    tenantTimezone: tenant?.settings?.timezone,
    minLeadScoreToDraft: tenant?.settings?.minLeadScoreToDraft,
    timeoutMs: 60_000,
  });
  const bytes = Buffer.from(envelopeToCsv(envelope), "utf8");
  const [job] = await db
    .insert(insightExportJobs)
    .values({
      tenantId,
      reportId,
      spec: version.spec,
      status: "done",
      csvBytes: bytes,
      rowCount: envelope.row_count,
      byteSize: bytes.length,
      startedAt: new Date(),
      completedAt: new Date(),
      expiresAt: new Date(Date.now() + EXPORT_TTL_MS),
    })
    .returning({ id: insightExportJobs.id });
  return { exportId: job.id, rowCount: envelope.row_count };
}

async function dispatchSchedules(tenantId: string, timeZone: string, now: Date): Promise<void> {
  const due = await db
    .select()
    .from(insightSchedules)
    .where(
      and(
        eq(insightSchedules.tenantId, tenantId),
        eq(insightSchedules.enabled, true),
        lte(insightSchedules.nextRunAt, now),
      ),
    );
  for (const schedule of due) {
    const tz = resolveTimeZone(schedule.timezone ?? timeZone);
    const nextRunAt = nextScheduleRun(schedule, tz, now);
    try {
      let message = "Scheduled report ran, but its report no longer exists.";
      if (schedule.targetKind === "report") {
        const result = await materializeScheduleExport(tenantId, schedule.targetId);
        if (result) {
          message = `Scheduled report is ready — ${result.rowCount} rows. Download under Insights → Reports (exports keep for 7 days).`;
          await emitActivity(tenantId, "insight_report_ready", message, {
            meta: { scheduleId: schedule.id, exportId: result.exportId },
          });
          await sendInsightsNotice(
            tenantId,
            schedule.recipients,
            "Your scheduled report is ready",
            `${message}`,
          );
        }
      }
    } catch (err) {
      console.error(`[insights_dispatch] schedule ${schedule.id} failed:`, err);
    } finally {
      await db
        .update(insightSchedules)
        .set({ lastRunAt: now, nextRunAt, updatedAt: new Date() })
        .where(eq(insightSchedules.id, schedule.id));
    }
  }
}

async function sweepAlerts(tenantId: string, timeZone: string, now: Date): Promise<void> {
  const alerts = await db
    .select()
    .from(insightAlerts)
    .where(and(eq(insightAlerts.tenantId, tenantId), eq(insightAlerts.enabled, true)));
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId));

  for (const alert of alerts) {
    if (alert.lastEvaluatedAt && now.getTime() - alert.lastEvaluatedAt.getTime() < ALERT_MIN_INTERVAL_MS) {
      continue;
    }
    // Defense in depth: a metric that became passive after the alert was
    // created must stop firing without anyone remembering to delete it.
    if (!metricAlertable(alert.metricKey).ok) continue;
    try {
      const envelope = await runReport(alert.spec, {
        tenantId,
        tenantTimezone: timeZone,
        minLeadScoreToDraft: tenant?.settings?.minLeadScoreToDraft,
        timeoutMs: 10_000,
      });
      const alias = alert.spec.measures[0]?.alias ?? alert.spec.measures[0]?.metric ?? alert.metricKey;
      const value = envelope.rows[0]?.measures[alias]?.value ?? null;
      const fired = shouldTrigger(value, alert, now);
      await db
        .update(insightAlerts)
        .set({
          lastEvaluatedAt: now,
          lastValue: value === null ? null : String(value),
          ...(fired ? { lastTriggeredAt: now } : {}),
          updatedAt: new Date(),
        })
        .where(eq(insightAlerts.id, alert.id));
      if (fired) {
        const format = envelope.columns.find((c) => c.key === alias)?.format;
        const message = `Alert "${alert.name}": ${alert.metricKey} is ${formatMetricValue(value, format)} (threshold ${alert.comparator} ${Number(alert.threshold)}).`;
        await emitActivity(tenantId, "insight_alert_triggered", message, {
          meta: { alertId: alert.id, value },
        });
        await emitAudit({
          tenantId,
          eventType: "insight.alert_triggered",
          entityType: "insight_alert",
          entityId: alert.id,
          payload: { metricKey: alert.metricKey, value, threshold: alert.threshold },
        });
        await sendInsightsNotice(tenantId, alert.notifyEmails, `CRM alert: ${alert.name}`, message);
      }
    } catch (err) {
      console.error(`[insights_dispatch] alert ${alert.id} failed:`, err);
    }
  }
}

export async function insightsDispatchStep(job: Job): Promise<void> {
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, job.tenantId));
  const timeZone = resolveTimeZone(tenant?.settings?.timezone);
  const now = new Date();

  if (!tenant || !insightsEnabled(tenant.settings)) {
    console.log(`[insights_dispatch] tenant ${job.tenantId}: feature off — chain ends here`);
    return;
  }

  const anchor = typeof job.payload.slot === "string" ? new Date(job.payload.slot) : now;
  let nextSlot = new Date(Math.max(anchor.getTime(), now.getTime()) + DISPATCH_INTERVAL_MS);
  if (job.dedupeKey && dispatchDedupeKey(job.tenantId, nextSlot) === job.dedupeKey) {
    nextSlot = new Date(nextSlot.getTime() + DISPATCH_INTERVAL_MS);
  }

  let failure: unknown;
  try {
    await dispatchSchedules(job.tenantId, timeZone, now);
    await sweepAlerts(job.tenantId, timeZone, now);
  } catch (err) {
    failure = err;
    console.error(`[insights_dispatch] failed for tenant ${job.tenantId}:`, err);
  }
  try {
    await enqueueInsightsDispatch(job.tenantId, nextSlot);
  } catch (err) {
    console.error("[insights_dispatch] FAILED TO SCHEDULE NEXT RUN — chain is broken:", err);
    if (!failure) failure = err;
  }
  if (failure) throw failure;
}
