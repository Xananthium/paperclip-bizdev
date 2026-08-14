import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { reportDefinitions, reportVersions } from "@/db/schema";
import { withAuth, withOwner } from "@/auth/api";
import { emitAudit } from "@/audit/emit";
import { requireInsights } from "@/insights/gate";

async function findReport(tenantId: string, id: string) {
  const [row] = await db
    .select()
    .from(reportDefinitions)
    .where(and(eq(reportDefinitions.id, id), eq(reportDefinitions.tenantId, tenantId)));
  return row;
}

export const GET = withAuth(async (_req, auth, params) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const report = await findReport(auth.tenant.id, params.id);
  if (!report) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const versions = await db
    .select()
    .from(reportVersions)
    .where(eq(reportVersions.reportId, report.id))
    .orderBy(desc(reportVersions.version));
  return NextResponse.json({ report, versions });
});

const patchSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  description: z.string().max(500).nullable().optional(),
});

export const PATCH = withAuth(async (req, auth, params) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request", details: parsed.error.flatten() }, { status: 400 });
  }
  const report = await findReport(auth.tenant.id, params.id);
  if (!report) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const [updated] = await db
    .update(reportDefinitions)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(reportDefinitions.id, report.id))
    .returning();
  return NextResponse.json({ report: updated });
});

/** DELETE = archive (soft). Owner-only: removing a shared report is
 * tenant-wide state. */
export const DELETE = withOwner(async (_req, auth, params) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const report = await findReport(auth.tenant.id, params.id);
  if (!report) return NextResponse.json({ error: "not_found" }, { status: 404 });
  await db
    .update(reportDefinitions)
    .set({ archivedAt: new Date(), updatedAt: new Date() })
    .where(eq(reportDefinitions.id, report.id));
  await emitAudit({
    tenantId: auth.tenant.id,
    eventType: "insight.report_archived",
    entityType: "insight_report",
    entityId: report.id,
    actorUserId: auth.user.id,
  });
  return NextResponse.json({ ok: true });
});
