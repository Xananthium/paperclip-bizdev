import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { reportDefinitions, reportVersions } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { emitAudit } from "@/audit/emit";
import { requireInsights } from "@/insights/gate";
import { parseReportSpec } from "@/insights/spec";
import { validateSpec } from "@/insights/validate";

/** Editing a report's spec = appending an immutable new version and moving
 * the current pointer. Old versions never change — that is what keeps
 * "what did this number mean in July" answerable. */
export const POST = withAuth(async (req, auth, params) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const [report] = await db
    .select()
    .from(reportDefinitions)
    .where(and(eq(reportDefinitions.id, params.id), eq(reportDefinitions.tenantId, auth.tenant.id)));
  if (!report) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const body = await req.json().catch(() => null);
  const parsed = parseReportSpec(body?.spec ?? body);
  if (!parsed.ok) {
    return NextResponse.json({ error: "invalid_spec", issues: parsed.issues }, { status: 400 });
  }
  const validation = validateSpec(parsed.spec);
  if (!validation.ok || !validation.resolved) {
    return NextResponse.json({ error: "invalid_spec", issues: validation.errors }, { status: 422 });
  }

  const [latest] = await db
    .select({ version: reportVersions.version })
    .from(reportVersions)
    .where(eq(reportVersions.reportId, report.id))
    .orderBy(desc(reportVersions.version))
    .limit(1);
  const [version] = await db
    .insert(reportVersions)
    .values({
      reportId: report.id,
      version: (latest?.version ?? 0) + 1,
      spec: parsed.spec,
      metricVersions: Object.fromEntries(validation.resolved.metrics.map((m) => [m.key, m.version])),
      createdByUserId: auth.user.id,
    })
    .returning();
  await db
    .update(reportDefinitions)
    .set({ currentVersionId: version.id, updatedAt: new Date() })
    .where(eq(reportDefinitions.id, report.id));
  await emitAudit({
    tenantId: auth.tenant.id,
    eventType: "insight.report_version_created",
    entityType: "insight_report",
    entityId: report.id,
    actorUserId: auth.user.id,
    payload: { version: version.version },
  });
  return NextResponse.json({ version });
});
