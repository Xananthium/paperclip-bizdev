import { NextResponse } from "next/server";
import { and, desc, eq, gte, isNotNull, sql as dsql } from "drizzle-orm";
import { db } from "@/db/client";
import { leads, schools, emails } from "@/db/schema";
import { withAuth } from "@/auth/api";

export const GET = withAuth(async (_req, auth) => {
  const tenantId = auth.tenant.id;

  const [schoolCount] = await db
    .select({ count: dsql<number>`count(*)::int` })
    .from(schools)
    .where(eq(schools.tenantId, tenantId));

  const [qualified] = await db
    .select({ count: dsql<number>`count(*)::int` })
    .from(leads)
    .where(and(eq(leads.tenantId, tenantId), gte(leads.score, 30)));

  const [sent] = await db
    .select({ count: dsql<number>`count(*)::int` })
    .from(emails)
    .where(and(eq(emails.tenantId, tenantId), eq(emails.status, "sent")));

  const [opened] = await db
    .select({ count: dsql<number>`count(*)::int` })
    .from(emails)
    .where(and(eq(emails.tenantId, tenantId), isNotNull(emails.openedAt)));

  const [replied] = await db
    .select({ count: dsql<number>`count(*)::int` })
    .from(emails)
    .where(and(eq(emails.tenantId, tenantId), isNotNull(emails.repliedAt)));

  const [pendingApproval] = await db
    .select({ count: dsql<number>`count(*)::int` })
    .from(emails)
    .where(and(eq(emails.tenantId, tenantId), eq(emails.status, "pending_approval")));

  const scoreBuckets = await db
    .select({
      bucket: dsql<string>`(width_bucket(${leads.score}, 0, 100, 5) - 1) * 20`,
      count: dsql<number>`count(*)::int`,
    })
    .from(leads)
    .where(eq(leads.tenantId, tenantId))
    .groupBy(dsql`1`)
    .orderBy(dsql`1`);

  const topProspects = await db
    .select({
      id: leads.id,
      score: leads.score,
      stage: leads.stage,
      schoolName: schools.name,
      state: schools.state,
    })
    .from(leads)
    .innerJoin(schools, eq(leads.schoolId, schools.id))
    .where(eq(leads.tenantId, tenantId))
    .orderBy(desc(leads.score))
    .limit(10);

  return NextResponse.json({
    schoolsFound: schoolCount?.count ?? 0,
    qualifiedLeads: qualified?.count ?? 0,
    emailsSent: sent?.count ?? 0,
    emailsOpened: opened?.count ?? 0,
    emailsReplied: replied?.count ?? 0,
    pendingApproval: pendingApproval?.count ?? 0,
    scoreBuckets,
    topProspects,
  });
});
