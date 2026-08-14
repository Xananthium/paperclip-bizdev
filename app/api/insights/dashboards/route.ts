import { NextResponse } from "next/server";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { dashboards, dashboardVersions } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { emitAudit } from "@/audit/emit";
import { requireInsights } from "@/insights/gate";
import { verifyWidgetReports } from "@/insights/dashboards";

export const GET = withAuth(async (req, auth) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const url = new URL(req.url);
  const includeArchived = url.searchParams.get("archived") === "1";
  const rows = await db
    .select()
    .from(dashboards)
    .where(
      includeArchived
        ? eq(dashboards.tenantId, auth.tenant.id)
        : and(eq(dashboards.tenantId, auth.tenant.id), isNull(dashboards.archivedAt)),
    )
    .orderBy(desc(dashboards.updatedAt));
  return NextResponse.json({ dashboards: rows });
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

const createSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(500).optional(),
  layout: z.object({ widgets: z.array(widgetSchema).max(20) }),
});

export const POST = withAuth(async (req, auth) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request", details: parsed.error.flatten() }, { status: 400 });
  }
  const widgetProblem = await verifyWidgetReports(auth.tenant.id, parsed.data.layout);
  if (widgetProblem) {
    return NextResponse.json({ error: "invalid_layout", detail: widgetProblem }, { status: 422 });
  }
  const [dashboard] = await db
    .insert(dashboards)
    .values({
      tenantId: auth.tenant.id,
      name: parsed.data.name,
      description: parsed.data.description ?? null,
      createdByUserId: auth.user.id,
    })
    .returning();
  const [version] = await db
    .insert(dashboardVersions)
    .values({
      dashboardId: dashboard.id,
      version: 1,
      layout: parsed.data.layout,
      createdByUserId: auth.user.id,
    })
    .returning();
  await db.update(dashboards).set({ currentVersionId: version.id }).where(eq(dashboards.id, dashboard.id));
  await emitAudit({
    tenantId: auth.tenant.id,
    eventType: "insight.dashboard_created",
    entityType: "insight_dashboard",
    entityId: dashboard.id,
    actorUserId: auth.user.id,
    payload: { name: parsed.data.name },
  });
  return NextResponse.json({ dashboard: { ...dashboard, currentVersionId: version.id }, version });
});
