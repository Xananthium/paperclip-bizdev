import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { insightExportJobs } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { emitAudit } from "@/audit/emit";
import { enqueueJob } from "@/worker/queue";
import { requireInsights } from "@/insights/gate";
import { parseReportSpec } from "@/insights/spec";
import { validateSpec } from "@/insights/validate";

export const GET = withAuth(async (_req, auth) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const rows = await db
    .select({
      id: insightExportJobs.id,
      reportId: insightExportJobs.reportId,
      status: insightExportJobs.status,
      error: insightExportJobs.error,
      rowCount: insightExportJobs.rowCount,
      byteSize: insightExportJobs.byteSize,
      createdAt: insightExportJobs.createdAt,
      completedAt: insightExportJobs.completedAt,
      expiresAt: insightExportJobs.expiresAt,
    })
    .from(insightExportJobs)
    .where(eq(insightExportJobs.tenantId, auth.tenant.id))
    .orderBy(desc(insightExportJobs.createdAt))
    .limit(50);
  return NextResponse.json({ exports: rows });
});

/** Request an async CSV export. The worker materializes it (cursor-streamed,
 * 50k-row cap) and the row expires after 7 days. */
export const POST = withAuth(async (req, auth) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const body = await req.json().catch(() => null);
  const parsed = parseReportSpec(body?.spec ?? body);
  if (!parsed.ok) {
    return NextResponse.json({ error: "invalid_spec", issues: parsed.issues }, { status: 400 });
  }
  const validation = validateSpec(parsed.spec);
  if (!validation.ok) {
    return NextResponse.json({ error: "invalid_spec", issues: validation.errors }, { status: 422 });
  }
  const [job] = await db
    .insert(insightExportJobs)
    .values({
      tenantId: auth.tenant.id,
      reportId: typeof body?.reportId === "string" ? body.reportId : null,
      spec: parsed.spec,
      requestedByUserId: auth.user.id,
    })
    .returning();
  await enqueueJob(auth.tenant.id, "insights_export", { exportJobId: job.id }, {
    dedupeKey: `insights-export:${auth.tenant.id}:${job.id}`,
  });
  await emitAudit({
    tenantId: auth.tenant.id,
    eventType: "insight.export_requested",
    entityType: "insight_export",
    entityId: job.id,
    actorUserId: auth.user.id,
  });
  return NextResponse.json({ export: { id: job.id, status: job.status } });
});
