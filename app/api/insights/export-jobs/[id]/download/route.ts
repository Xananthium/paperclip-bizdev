import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { insightExportJobs } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { emitAudit } from "@/audit/emit";
import { requireInsights } from "@/insights/gate";

/** Download a completed export. 410 after expiry (bytes are pruned); every
 * download is audited — exports are the blueprint's canonical audit case. */
export const GET = withAuth(async (_req, auth, params) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const [job] = await db
    .select()
    .from(insightExportJobs)
    .where(and(eq(insightExportJobs.id, params.id), eq(insightExportJobs.tenantId, auth.tenant.id)));
  if (!job) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (job.status !== "done") {
    return NextResponse.json({ error: "not_ready", status: job.status }, { status: 409 });
  }
  if (!job.csvBytes || (job.expiresAt && job.expiresAt < new Date())) {
    return NextResponse.json({ error: "expired" }, { status: 410 });
  }
  await emitAudit({
    tenantId: auth.tenant.id,
    eventType: "insight.export_downloaded",
    entityType: "insight_export",
    entityId: job.id,
    actorUserId: auth.user.id,
    payload: { rowCount: job.rowCount, byteSize: job.byteSize },
  });
  return new NextResponse(new Uint8Array(job.csvBytes), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="insights-export-${job.id.slice(0, 8)}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
});
