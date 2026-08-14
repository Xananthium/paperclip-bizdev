import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { insightSchedules, reportDefinitions, memberships, users } from "@/db/schema";
import { withAuth, withOwner } from "@/auth/api";
import { emitAudit } from "@/audit/emit";
import { requireInsights } from "@/insights/gate";
import { nextScheduleRun, resolveTimeZone } from "@/insights/time";

export const GET = withAuth(async (_req, auth) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const rows = await db
    .select()
    .from(insightSchedules)
    .where(eq(insightSchedules.tenantId, auth.tenant.id))
    .orderBy(desc(insightSchedules.createdAt));
  return NextResponse.json({ schedules: rows });
});

const createSchema = z.object({
  targetKind: z.literal("report"),
  targetId: z.string().uuid(),
  cadence: z.enum(["daily", "weekly", "monthly"]),
  hourLocal: z.number().int().min(0).max(23).default(8),
  weekday: z.number().int().min(1).max(7).optional(),
  dayOfMonth: z.number().int().min(1).max(28).optional(),
  recipients: z.array(z.string().email()).max(10).default([]),
});

/** Owner-only: a schedule causes recurring outbound email — tenant-wide
 * state. Recipients must be members of this workspace (reports can contain
 * customer data; delivery never goes to arbitrary addresses). */
export const POST = withOwner(async (req, auth) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request", details: parsed.error.flatten() }, { status: 400 });
  }
  const [report] = await db
    .select({ id: reportDefinitions.id })
    .from(reportDefinitions)
    .where(and(eq(reportDefinitions.id, parsed.data.targetId), eq(reportDefinitions.tenantId, auth.tenant.id)));
  if (!report) return NextResponse.json({ error: "report_not_found" }, { status: 422 });

  if (parsed.data.recipients.length) {
    const memberRows = await db
      .select({ email: users.email })
      .from(memberships)
      .innerJoin(users, eq(memberships.userId, users.id))
      .where(eq(memberships.tenantId, auth.tenant.id));
    const memberEmails = new Set(memberRows.map((m) => m.email.toLowerCase()));
    const outsiders = parsed.data.recipients.filter((r) => !memberEmails.has(r.toLowerCase()));
    if (outsiders.length) {
      return NextResponse.json(
        { error: "recipients_not_members", detail: `Not workspace members: ${outsiders.join(", ")}` },
        { status: 422 },
      );
    }
  }

  const timeZone = resolveTimeZone(auth.tenant.settings.timezone);
  const scheduleShape = {
    cadence: parsed.data.cadence,
    hourLocal: parsed.data.hourLocal,
    weekday: parsed.data.weekday ?? null,
    dayOfMonth: parsed.data.dayOfMonth ?? null,
  };
  const [created] = await db
    .insert(insightSchedules)
    .values({
      tenantId: auth.tenant.id,
      targetKind: "report",
      targetId: parsed.data.targetId,
      ...scheduleShape,
      recipients: parsed.data.recipients,
      nextRunAt: nextScheduleRun(scheduleShape, timeZone, new Date()),
      createdByUserId: auth.user.id,
    })
    .returning();
  await emitAudit({
    tenantId: auth.tenant.id,
    eventType: "insight.schedule_created",
    entityType: "insight_schedule",
    entityId: created.id,
    actorUserId: auth.user.id,
    payload: { cadence: parsed.data.cadence, recipients: parsed.data.recipients.length },
  });
  return NextResponse.json({ schedule: created });
});
