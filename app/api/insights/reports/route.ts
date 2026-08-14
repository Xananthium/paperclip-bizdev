import { NextResponse } from "next/server";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { reportDefinitions, reportVersions } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { emitAudit } from "@/audit/emit";
import { requireInsights } from "@/insights/gate";
import { parseReportSpec } from "@/insights/spec";
import { validateSpec } from "@/insights/validate";

export const GET = withAuth(async (req, auth) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const url = new URL(req.url);
  const includeArchived = url.searchParams.get("archived") === "1";
  const rows = await db
    .select()
    .from(reportDefinitions)
    .where(
      includeArchived
        ? eq(reportDefinitions.tenantId, auth.tenant.id)
        : and(eq(reportDefinitions.tenantId, auth.tenant.id), isNull(reportDefinitions.archivedAt)),
    )
    .orderBy(desc(reportDefinitions.updatedAt));
  return NextResponse.json({ reports: rows });
});

const createSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(500).optional(),
  spec: z.unknown(),
});

/** Create a report definition + its immutable version 1. */
export const POST = withAuth(async (req, auth) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request", details: parsed.error.flatten() }, { status: 400 });
  }
  const specParsed = parseReportSpec(parsed.data.spec);
  if (!specParsed.ok) {
    return NextResponse.json({ error: "invalid_spec", issues: specParsed.issues }, { status: 400 });
  }
  const validation = validateSpec(specParsed.spec);
  if (!validation.ok || !validation.resolved) {
    return NextResponse.json({ error: "invalid_spec", issues: validation.errors }, { status: 422 });
  }

  const [definition] = await db
    .insert(reportDefinitions)
    .values({
      tenantId: auth.tenant.id,
      name: parsed.data.name,
      description: parsed.data.description ?? null,
      createdByUserId: auth.user.id,
    })
    .returning();
  const [version] = await db
    .insert(reportVersions)
    .values({
      reportId: definition.id,
      version: 1,
      spec: specParsed.spec,
      metricVersions: Object.fromEntries(validation.resolved.metrics.map((m) => [m.key, m.version])),
      createdByUserId: auth.user.id,
    })
    .returning();
  await db
    .update(reportDefinitions)
    .set({ currentVersionId: version.id })
    .where(eq(reportDefinitions.id, definition.id));

  await emitAudit({
    tenantId: auth.tenant.id,
    eventType: "insight.report_created",
    entityType: "insight_report",
    entityId: definition.id,
    actorUserId: auth.user.id,
    payload: { name: parsed.data.name },
  });
  return NextResponse.json({ report: { ...definition, currentVersionId: version.id }, version });
});
