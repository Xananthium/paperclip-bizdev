/** Materialize one Insights CSV export: run the frozen spec, serialize,
 * store the bytes on the job row (bytea — no shared volume in the compose
 * split), stamp expiry. Failures are recorded on the row so the UI can show
 * them; the queue's retry/backoff applies on top. */
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { insightExportJobs, tenants } from "@/db/schema";
import type { Job } from "@/worker/queue";
import { emitAudit } from "@/audit/emit";
import { runReport } from "@/insights/run";
import { envelopeToCsv } from "@/insights/csv";

const EXPORT_TTL_MS = 7 * 24 * 3_600_000;
const EXPORT_TIMEOUT_MS = 60_000;

export async function insightsExportStep(job: Job): Promise<void> {
  const exportJobId = String(job.payload.exportJobId ?? "");
  const [row] = await db
    .select()
    .from(insightExportJobs)
    .where(eq(insightExportJobs.id, exportJobId));
  if (!row || row.tenantId !== job.tenantId) {
    console.warn(`[insights_export] job row ${exportJobId} missing — nothing to do`);
    return;
  }
  if (row.status === "done") return; // idempotent re-run

  await db
    .update(insightExportJobs)
    .set({ status: "running", startedAt: new Date(), error: null })
    .where(eq(insightExportJobs.id, row.id));

  try {
    const [tenant] = await db.select().from(tenants).where(eq(tenants.id, row.tenantId));
    const envelope = await runReport(row.spec, {
      tenantId: row.tenantId,
      tenantTimezone: tenant?.settings?.timezone,
      minLeadScoreToDraft: tenant?.settings?.minLeadScoreToDraft,
      timeoutMs: EXPORT_TIMEOUT_MS,
    });
    const csv = envelopeToCsv(envelope);
    const bytes = Buffer.from(csv, "utf8");
    await db
      .update(insightExportJobs)
      .set({
        status: "done",
        csvBytes: bytes,
        rowCount: envelope.row_count,
        byteSize: bytes.length,
        completedAt: new Date(),
        expiresAt: new Date(Date.now() + EXPORT_TTL_MS),
      })
      .where(eq(insightExportJobs.id, row.id));
    await emitAudit({
      tenantId: row.tenantId,
      eventType: "insight.export_completed",
      entityType: "insight_export",
      entityId: row.id,
      payload: { rowCount: envelope.row_count, byteSize: bytes.length },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db
      .update(insightExportJobs)
      .set({ status: "failed", error: message.slice(0, 500), completedAt: new Date() })
      .where(eq(insightExportJobs.id, row.id));
    throw err;
  }
}
