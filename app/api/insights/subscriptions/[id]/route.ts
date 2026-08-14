import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { insightSchedules } from "@/db/schema";
import { withOwner } from "@/auth/api";
import { emitAudit } from "@/audit/emit";
import { requireInsights } from "@/insights/gate";
import { nextScheduleRun, resolveTimeZone } from "@/insights/time";

const patchSchema = z.object({ enabled: z.boolean().optional() });

export const PATCH = withOwner(async (req, auth, params) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const [row] = await db
    .select()
    .from(insightSchedules)
    .where(and(eq(insightSchedules.id, params.id), eq(insightSchedules.tenantId, auth.tenant.id)));
  if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const timeZone = resolveTimeZone(row.timezone ?? auth.tenant.settings.timezone);
  const [updated] = await db
    .update(insightSchedules)
    .set({
      enabled: parsed.data.enabled ?? row.enabled,
      // Re-enabling recomputes the next slot so it can't fire instantly for
      // every interval missed while disabled.
      ...(parsed.data.enabled === true ? { nextRunAt: nextScheduleRun(row, timeZone, new Date()) } : {}),
      updatedAt: new Date(),
    })
    .where(eq(insightSchedules.id, row.id))
    .returning();
  await emitAudit({
    tenantId: auth.tenant.id,
    eventType: "insight.schedule_updated",
    entityType: "insight_schedule",
    entityId: row.id,
    actorUserId: auth.user.id,
    payload: { enabled: updated.enabled },
  });
  return NextResponse.json({ schedule: updated });
});

export const DELETE = withOwner(async (_req, auth, params) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const [row] = await db
    .select({ id: insightSchedules.id })
    .from(insightSchedules)
    .where(and(eq(insightSchedules.id, params.id), eq(insightSchedules.tenantId, auth.tenant.id)));
  if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });
  await db.delete(insightSchedules).where(eq(insightSchedules.id, row.id));
  await emitAudit({
    tenantId: auth.tenant.id,
    eventType: "insight.schedule_deleted",
    entityType: "insight_schedule",
    entityId: row.id,
    actorUserId: auth.user.id,
  });
  return NextResponse.json({ ok: true });
});
