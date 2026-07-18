import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { leads, schools } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { withTenant } from "@/db/tenant";

export const GET = withAuth(async (_req, auth) => {
  const t = withTenant(auth.tenant.id);
  const rows = await db
    .select({
      id: leads.id,
      score: leads.score,
      stage: leads.stage,
      summary: leads.summary,
      nextActionAt: leads.nextActionAt,
      updatedAt: leads.updatedAt,
      schoolId: schools.id,
      schoolName: schools.name,
      schoolType: schools.type,
      city: schools.city,
      state: schools.state,
      websiteUrl: schools.websiteUrl,
      crawlStatus: schools.crawlStatus,
    })
    .from(leads)
    .innerJoin(schools, eq(leads.schoolId, schools.id))
    .where(t(leads.tenantId))
    .orderBy(desc(leads.score), desc(leads.updatedAt))
    .limit(500);
  return NextResponse.json({ leads: rows });
});
