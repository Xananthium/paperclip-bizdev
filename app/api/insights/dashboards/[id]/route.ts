import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { dashboards, dashboardVersions } from "@/db/schema";
import { withAuth, withOwner } from "@/auth/api";
import { emitAudit } from "@/audit/emit";
import { requireInsights } from "@/insights/gate";
import { verifyWidgetReports } from "@/insights/dashboards";

async function findDashboard(tenantId: string, id: string) {
  const [row] = await db
    .select()
    .from(dashboards)
    .where(and(eq(dashboards.id, id), eq(dashboards.tenantId, tenantId)));
  return row;
}

export const GET = withAuth(async (_req, auth, params) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const dashboard = await findDashboard(auth.tenant.id, params.id);
  if (!dashboard) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const versions = await db
    .select()
    .from(dashboardVersions)
    .where(eq(dashboardVersions.dashboardId, dashboard.id))
    .orderBy(desc(dashboardVersions.version));
  return NextResponse.json({ dashboard, versions });
});

const widgetSchema = z.object({
  id: z.string().min(1).max(60),
  reportId: z.string().uuid(),
  reportVersionId: z.string().uuid().nullable(),
  viz: z.enum(["stat", "line", "bar", "stacked_bar", "funnel", "donut", "table"]),
  title: z.string().max(120).optional(),
  x: z.number().int().min(0).max(11),
  y: z.number().int().min(0).max(200),
  w: z.number().int().min(1).max(12),
  h: z.number().int().min(1).max(12),
});

const patchSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  description: z.string().max(500).nullable().optional(),
  /** Providing a layout publishes a NEW immutable version. */
  layout: z.object({ widgets: z.array(widgetSchema).max(20) }).optional(),
});

export const PATCH = withAuth(async (req, auth, params) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request", details: parsed.error.flatten() }, { status: 400 });
  }
  const dashboard = await findDashboard(auth.tenant.id, params.id);
  if (!dashboard) return NextResponse.json({ error: "not_found" }, { status: 404 });

  let currentVersionId = dashboard.currentVersionId;
  if (parsed.data.layout) {
    const widgetProblem = await verifyWidgetReports(auth.tenant.id, parsed.data.layout);
    if (widgetProblem) {
      return NextResponse.json({ error: "invalid_layout", detail: widgetProblem }, { status: 422 });
    }
    const [latest] = await db
      .select({ version: dashboardVersions.version })
      .from(dashboardVersions)
      .where(eq(dashboardVersions.dashboardId, dashboard.id))
      .orderBy(desc(dashboardVersions.version))
      .limit(1);
    const [version] = await db
      .insert(dashboardVersions)
      .values({
        dashboardId: dashboard.id,
        version: (latest?.version ?? 0) + 1,
        layout: parsed.data.layout,
        createdByUserId: auth.user.id,
      })
      .returning();
    currentVersionId = version.id;
    await emitAudit({
      tenantId: auth.tenant.id,
      eventType: "insight.dashboard_version_created",
      entityType: "insight_dashboard",
      entityId: dashboard.id,
      actorUserId: auth.user.id,
      payload: { version: version.version },
    });
  }

  const [updated] = await db
    .update(dashboards)
    .set({
      name: parsed.data.name ?? dashboard.name,
      description: parsed.data.description === undefined ? dashboard.description : parsed.data.description,
      currentVersionId,
      updatedAt: new Date(),
    })
    .where(eq(dashboards.id, dashboard.id))
    .returning();
  return NextResponse.json({ dashboard: updated });
});

export const DELETE = withOwner(async (_req, auth, params) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const dashboard = await findDashboard(auth.tenant.id, params.id);
  if (!dashboard) return NextResponse.json({ error: "not_found" }, { status: 404 });
  await db
    .update(dashboards)
    .set({ archivedAt: new Date(), updatedAt: new Date() })
    .where(eq(dashboards.id, dashboard.id));
  await emitAudit({
    tenantId: auth.tenant.id,
    eventType: "insight.dashboard_archived",
    entityType: "insight_dashboard",
    entityId: dashboard.id,
    actorUserId: auth.user.id,
  });
  return NextResponse.json({ ok: true });
});
