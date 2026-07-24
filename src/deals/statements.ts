/** Shared commission-statement query logic — the single source of truth
 * used by BOTH `app/api/crm/statements/route.ts` and
 * `app/(app)/commission/page.tsx`, so the API and the page can never drift
 * out of sync on what a "statement" contains. */
import { and, eq, gte, lt } from "drizzle-orm";
import { db } from "@/db/client";
import { deals, schools, dealCollections } from "@/db/schema";
import { dealCommissionSummary, type CollectionForCommission } from "./commission";
import { getMonthBounds } from "./period";

export interface StatementRow {
  school: string;
  dealName: string;
  dealValueCents: number;
  collectedCents: number;
  excludedCents: number;
  commissionEarnedCents: number;
  commissionPaidCents: number;
  balanceCents: number;
}

export interface StatementTotals {
  totalDealValueCents: number;
  totalCollectedCents: number;
  totalExcludedCents: number;
  totalCommissionEarnedCents: number;
  totalCommissionPaidCents: number;
  totalBalanceCents: number;
}

/** Builds a per-deal commission statement for `period` ("YYYY-MM"),
 * restricted to deals with at least one collection recorded in that period.
 *
 * Follows the fan-out-avoidance pattern from app/(app)/deals/page.tsx:
 * fetch `dealCollections` joined (safely, many-to-one) to `deals` and
 * `schools`, then group the fetched rows by deal id IN JS before calling
 * `dealCommissionSummary` per deal — never aggregate collections against
 * deals via a DB-level JOIN+GROUP BY, which would corrupt sums under the
 * one-deal-to-many-collections fan-out. */
export async function buildCommissionStatement(
  tenantId: string,
  period: string,
  fallbackRateBps: number,
  repId?: string,
): Promise<{ rows: StatementRow[]; totals: StatementTotals }> {
  const { start, end } = getMonthBounds(period);

  const conditions = [
    eq(dealCollections.tenantId, tenantId),
    gte(dealCollections.collectedAt, start),
    lt(dealCollections.collectedAt, end),
  ];
  if (repId) conditions.push(eq(deals.ownerUserId, repId));

  const collectionRows = await db
    .select({
      dealId: deals.id,
      dealName: deals.name,
      dealValueCents: deals.dealValueCents,
      schoolName: schools.name,
      amountCents: dealCollections.amountCents,
      excludedTaxCents: dealCollections.excludedTaxCents,
      excludedShippingCents: dealCollections.excludedShippingCents,
      excludedPassthroughCents: dealCollections.excludedPassthroughCents,
      commissionRateSnapshotBps: dealCollections.commissionRateSnapshotBps,
      commissionPaidCents: dealCollections.commissionPaidCents,
    })
    .from(dealCollections)
    .innerJoin(deals, eq(dealCollections.dealId, deals.id))
    .innerJoin(schools, eq(deals.schoolId, schools.id))
    .where(and(...conditions));

  interface DealGroup {
    dealName: string;
    dealValueCents: number;
    schoolName: string;
    excludedCents: number;
    collections: CollectionForCommission[];
  }

  const dealGroups = new Map<string, DealGroup>();
  for (const row of collectionRows) {
    const group = dealGroups.get(row.dealId) ?? {
      dealName: row.dealName,
      dealValueCents: row.dealValueCents,
      schoolName: row.schoolName,
      excludedCents: 0,
      collections: [],
    };
    group.excludedCents +=
      row.excludedTaxCents + row.excludedShippingCents + row.excludedPassthroughCents;
    group.collections.push({
      amountCents: row.amountCents,
      commissionRateSnapshotBps: row.commissionRateSnapshotBps,
      commissionPaidCents: row.commissionPaidCents,
    });
    dealGroups.set(row.dealId, group);
  }

  const rows: StatementRow[] = [];
  for (const group of dealGroups.values()) {
    const summary = dealCommissionSummary(group.collections, fallbackRateBps);
    rows.push({
      school: group.schoolName,
      dealName: group.dealName,
      dealValueCents: group.dealValueCents,
      collectedCents: summary.collectedCents,
      excludedCents: group.excludedCents,
      commissionEarnedCents: summary.earnedCents,
      commissionPaidCents: summary.paidCents,
      balanceCents: summary.balanceCents,
    });
  }

  rows.sort((a, b) => a.school.localeCompare(b.school));

  const totals: StatementTotals = rows.reduce(
    (acc, row) => ({
      totalDealValueCents: acc.totalDealValueCents + row.dealValueCents,
      totalCollectedCents: acc.totalCollectedCents + row.collectedCents,
      totalExcludedCents: acc.totalExcludedCents + row.excludedCents,
      totalCommissionEarnedCents: acc.totalCommissionEarnedCents + row.commissionEarnedCents,
      totalCommissionPaidCents: acc.totalCommissionPaidCents + row.commissionPaidCents,
      totalBalanceCents: acc.totalBalanceCents + row.balanceCents,
    }),
    {
      totalDealValueCents: 0,
      totalCollectedCents: 0,
      totalExcludedCents: 0,
      totalCommissionEarnedCents: 0,
      totalCommissionPaidCents: 0,
      totalBalanceCents: 0,
    },
  );

  return { rows, totals };
}
