import { NextResponse } from "next/server";
import { and, eq, gte, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { tenants, leads } from "@/db/schema";
import { withAuth, withOwner } from "@/auth/api";
import {
  MIN_LEAD_SCORE_CEILING,
  MIN_LEAD_SCORE_FLOOR,
  normalizeThreshold,
} from "@/scoring/threshold";

const saveSchema = z.object({
  minLeadScoreToDraft: z
    .number()
    .int()
    .min(MIN_LEAD_SCORE_FLOOR)
    .max(MIN_LEAD_SCORE_CEILING),
});

/** How many leads clear a given bar right now — so the threshold is chosen
 * against the real distribution instead of a number that sounds good. */
export const GET = withAuth(async (req, auth) => {
  const url = new URL(req.url);
  const requested = Number(url.searchParams.get("threshold"));
  const threshold = normalizeThreshold(
    Number.isFinite(requested) ? requested : auth.tenant.settings.minLeadScoreToDraft,
  );

  const [qualifying] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(leads)
    .where(and(eq(leads.tenantId, auth.tenant.id), gte(leads.score, threshold)));

  const [total] = await db
    .select({ count: sql<number>`count(*)::int`, max: sql<number>`coalesce(max(score), 0)::int` })
    .from(leads)
    .where(eq(leads.tenantId, auth.tenant.id));

  return NextResponse.json({
    threshold,
    qualifyingLeads: qualifying.count,
    totalLeads: total.count,
    highestScore: total.max,
  });
});

export const POST = withOwner(async (req, auth) => {
  if (auth.role !== "owner") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const parsed = saveSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, auth.tenant.id));
  const settingsUpdate = {
    ...tenant.settings,
    minLeadScoreToDraft: parsed.data.minLeadScoreToDraft,
  };

  await db.update(tenants).set({ settings: settingsUpdate }).where(eq(tenants.id, auth.tenant.id));

  return NextResponse.json({ ok: true, minLeadScoreToDraft: parsed.data.minLeadScoreToDraft });
});
