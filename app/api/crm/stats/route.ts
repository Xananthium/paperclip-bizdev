import { NextResponse } from "next/server";
import { and, desc, eq, gte, isNotNull, notInArray, sql as dsql } from "drizzle-orm";
import { db } from "@/db/client";
import { leads, schools, emails, deals, protectedAccounts } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { buildCommissionStatement } from "@/deals/statements";
import { currentPeriod } from "@/deals/period";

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

  // Open pipeline value: sum in JS over the fetched rows rather than a raw
  // SQL SUM, per this codebase's preference for anything touching money
  // (avoids the Postgres bigint-string cast gotcha entirely).
  const openDealValues = await db
    .select({ dealValueCents: deals.dealValueCents })
    .from(deals)
    .where(and(eq(deals.tenantId, tenantId), notInArray(deals.stage, ["closed_won", "closed_lost"])));
  const openPipelineCents = openDealValues.reduce((sum, row) => sum + row.dealValueCents, 0);

  const { totals: commissionTotals } = await buildCommissionStatement(
    tenantId,
    currentPeriod(),
    auth.tenant.settings.commissionRateBps ?? 2000,
  );

  const [protectedAccountsCount] = await db
    .select({ count: dsql<number>`count(*)::int` })
    .from(protectedAccounts)
    .where(and(eq(protectedAccounts.tenantId, tenantId), eq(protectedAccounts.status, "accepted")));

  return NextResponse.json({
    schoolsFound: schoolCount?.count ?? 0,
    qualifiedLeads: qualified?.count ?? 0,
    emailsSent: sent?.count ?? 0,
    emailsOpened: opened?.count ?? 0,
    emailsReplied: replied?.count ?? 0,
    pendingApproval: pendingApproval?.count ?? 0,
    scoreBuckets,
    topProspects,
    openPipelineCents,
    commissionEarnedThisMonthCents: commissionTotals.totalCommissionEarnedCents,
    protectedAccountsCount: protectedAccountsCount?.count ?? 0,
  });
});
