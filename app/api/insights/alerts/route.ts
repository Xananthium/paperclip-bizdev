import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { insightAlerts, memberships, users } from "@/db/schema";
import { withAuth, withOwner } from "@/auth/api";
import { emitAudit } from "@/audit/emit";
import { requireInsights } from "@/insights/gate";
import { metricAlertable } from "@/insights/validate";
import { getMetric } from "@/insights/metrics/catalog";
import type { ReportSpec } from "@/insights/spec";
import { RELATIVE_PERIODS } from "@/insights/time";

export const GET = withAuth(async (_req, auth) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const rows = await db
    .select()
    .from(insightAlerts)
    .where(eq(insightAlerts.tenantId, auth.tenant.id))
    .orderBy(desc(insightAlerts.createdAt));
  return NextResponse.json({ alerts: rows });
});

const createSchema = z.object({
  name: z.string().min(2).max(120),
  metricKey: z.string().min(2).max(60),
  comparator: z.enum(["gte", "lte"]),
  threshold: z.number().finite(),
  windowPeriod: z.enum(RELATIVE_PERIODS as [string, ...string[]]).default("last_7d"),
  cooldownHours: z.number().int().min(1).max(168).default(24),
  notifyEmails: z.array(z.string().email()).max(10).default([]),
});

/** Owner-only. The alert's spec is built HERE from the metric key — the
 * client never supplies a spec, so an alert can only ever watch a single
 * catalog metric over a relative window. Passive metrics are refused (and
 * re-refused at sweep time). */
export const POST = withOwner(async (req, auth) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request", details: parsed.error.flatten() }, { status: 400 });
  }
  const alertable = metricAlertable(parsed.data.metricKey);
  if (!alertable.ok) {
    return NextResponse.json({ error: "metric_not_alertable", detail: alertable.reason }, { status: 422 });
  }
  const metric = getMetric(parsed.data.metricKey)!;

  if (parsed.data.notifyEmails.length) {
    const memberRows = await db
      .select({ email: users.email })
      .from(memberships)
      .innerJoin(users, eq(memberships.userId, users.id))
      .where(eq(memberships.tenantId, auth.tenant.id));
    const memberEmails = new Set(memberRows.map((m) => m.email.toLowerCase()));
    const outsiders = parsed.data.notifyEmails.filter((r) => !memberEmails.has(r.toLowerCase()));
    if (outsiders.length) {
      return NextResponse.json(
        { error: "recipients_not_members", detail: `Not workspace members: ${outsiders.join(", ")}` },
        { status: 422 },
      );
    }
  }

  const spec: ReportSpec = {
    schema_version: 1,
    data_source: metric.source,
    measures: [{ metric: metric.key }],
    dimensions: [],
    time_range:
      metric.timeBasis === "snapshot"
        ? { mode: "all_time" }
        : { mode: "relative", relative_period: parsed.data.windowPeriod },
    comparison: "none",
    row_limit: 1,
    include_other_bucket: false,
  };

  const [created] = await db
    .insert(insightAlerts)
    .values({
      tenantId: auth.tenant.id,
      name: parsed.data.name,
      metricKey: parsed.data.metricKey,
      spec,
      comparator: parsed.data.comparator,
      threshold: String(parsed.data.threshold),
      cooldownHours: parsed.data.cooldownHours,
      notifyEmails: parsed.data.notifyEmails,
      createdByUserId: auth.user.id,
    })
    .returning();
  await emitAudit({
    tenantId: auth.tenant.id,
    eventType: "insight.alert_created",
    entityType: "insight_alert",
    entityId: created.id,
    actorUserId: auth.user.id,
    payload: { metricKey: created.metricKey, comparator: created.comparator, threshold: created.threshold },
  });
  return NextResponse.json({ alert: created });
});
