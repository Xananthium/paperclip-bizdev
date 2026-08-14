import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { insightExportJobs } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { requireInsights } from "@/insights/gate";

export const GET = withAuth(async (_req, auth, params) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const [job] = await db
    .select({
      id: insightExportJobs.id,
      status: insightExportJobs.status,
      error: insightExportJobs.error,
      rowCount: insightExportJobs.rowCount,
      byteSize: insightExportJobs.byteSize,
      createdAt: insightExportJobs.createdAt,
      completedAt: insightExportJobs.completedAt,
      expiresAt: insightExportJobs.expiresAt,
    })
    .from(insightExportJobs)
    .where(and(eq(insightExportJobs.id, params.id), eq(insightExportJobs.tenantId, auth.tenant.id)));
  if (!job) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ export: job });
});
