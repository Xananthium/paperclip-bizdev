import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { insightAlerts } from "@/db/schema";
import { withOwner } from "@/auth/api";
import { emitAudit } from "@/audit/emit";
import { requireInsights } from "@/insights/gate";

const patchSchema = z.object({
  enabled: z.boolean().optional(),
  threshold: z.number().finite().optional(),
  cooldownHours: z.number().int().min(1).max(168).optional(),
});

export const PATCH = withOwner(async (req, auth, params) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const [row] = await db
    .select()
    .from(insightAlerts)
    .where(and(eq(insightAlerts.id, params.id), eq(insightAlerts.tenantId, auth.tenant.id)));
  if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const [updated] = await db
    .update(insightAlerts)
    .set({
      enabled: parsed.data.enabled ?? row.enabled,
      threshold: parsed.data.threshold !== undefined ? String(parsed.data.threshold) : row.threshold,
      cooldownHours: parsed.data.cooldownHours ?? row.cooldownHours,
      updatedAt: new Date(),
    })
    .where(eq(insightAlerts.id, row.id))
    .returning();
  await emitAudit({
    tenantId: auth.tenant.id,
    eventType: "insight.alert_updated",
    entityType: "insight_alert",
    entityId: row.id,
    actorUserId: auth.user.id,
    payload: { enabled: updated.enabled, threshold: updated.threshold },
  });
  return NextResponse.json({ alert: updated });
});

export const DELETE = withOwner(async (_req, auth, params) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const [row] = await db
    .select({ id: insightAlerts.id })
    .from(insightAlerts)
    .where(and(eq(insightAlerts.id, params.id), eq(insightAlerts.tenantId, auth.tenant.id)));
  if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });
  await db.delete(insightAlerts).where(eq(insightAlerts.id, row.id));
  await emitAudit({
    tenantId: auth.tenant.id,
    eventType: "insight.alert_deleted",
    entityType: "insight_alert",
    entityId: row.id,
    actorUserId: auth.user.id,
  });
  return NextResponse.json({ ok: true });
});
