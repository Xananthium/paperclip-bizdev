import { NextResponse } from "next/server";
import { and, desc, eq, ilike, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { deals, dealStageHistory, dealCollections, schools, users, contacts, leads, memberships } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { emitActivity } from "@/activity/emit";
import { dealCommissionSummary, type CollectionForCommission } from "@/deals/commission";

const DEAL_STAGE_VALUES = [
  "target",
  "qualified",
  "discovery",
  "stakeholder_map",
  "program_design",
  "budget_procurement",
  "proposal_pilot",
  "contract_review",
  "closed_won",
  "closed_lost",
] as const;

function isValidDateString(value: string): boolean {
  return !Number.isNaN(Date.parse(value));
}

const createDealSchema = z.object({
  schoolId: z.string().uuid(),
  name: z.string().min(2).max(200),
  dealValueCents: z.number().int().min(0).optional().default(0),
  stage: z.enum(DEAL_STAGE_VALUES).optional().default("target"),
  ownerUserId: z.string().uuid().optional(),
  expectedCloseDate: z.string().refine(isValidDateString, "invalid date").optional(),
  primaryContactId: z.string().uuid().optional(),
  leadId: z.string().uuid().optional(),
});

/** List deals for the tenant, with the school/owner joined in and a
 * commission-to-date figure attached per row so the deals table can render
 * it without a separate round trip. */
export const GET = withAuth(async (req, auth) => {
  const url = new URL(req.url);
  const stage = url.searchParams.get("stage");
  const q = url.searchParams.get("q");

  const conditions = [eq(deals.tenantId, auth.tenant.id)];
  if (stage) conditions.push(eq(deals.stage, stage as (typeof DEAL_STAGE_VALUES)[number]));
  if (q) {
    const like = `%${q}%`;
    const searchCondition = or(ilike(deals.name, like), ilike(schools.name, like));
    if (searchCondition) conditions.push(searchCondition);
  }

  const rows = await db
    .select({
      id: deals.id,
      name: deals.name,
      stage: deals.stage,
      dealValueCents: deals.dealValueCents,
      expectedCloseDate: deals.expectedCloseDate,
      schoolName: schools.name,
      ownerName: users.name,
    })
    .from(deals)
    .innerJoin(schools, eq(deals.schoolId, schools.id))
    .leftJoin(users, eq(deals.ownerUserId, users.id))
    .where(and(...conditions))
    .orderBy(desc(deals.updatedAt))
    .limit(500);

  const dealIds = rows.map((row) => row.id);
  const collectionRows =
    dealIds.length > 0
      ? await db
          .select({
            dealId: dealCollections.dealId,
            amountCents: dealCollections.amountCents,
            commissionRateSnapshotBps: dealCollections.commissionRateSnapshotBps,
            commissionPaidCents: dealCollections.commissionPaidCents,
          })
          .from(dealCollections)
          .where(
            and(eq(dealCollections.tenantId, auth.tenant.id), inArray(dealCollections.dealId, dealIds)),
          )
      : [];

  const collectionsByDeal = new Map<string, CollectionForCommission[]>();
  for (const collection of collectionRows) {
    const list = collectionsByDeal.get(collection.dealId) ?? [];
    list.push({
      amountCents: collection.amountCents,
      commissionRateSnapshotBps: collection.commissionRateSnapshotBps,
      commissionPaidCents: collection.commissionPaidCents,
    });
    collectionsByDeal.set(collection.dealId, list);
  }

  const fallbackRateBps = auth.tenant.settings.commissionRateBps ?? 2000;

  const dealsWithCommission = rows.map((row) => {
    const summary = dealCommissionSummary(collectionsByDeal.get(row.id) ?? [], fallbackRateBps);
    return {
      ...row,
      commissionEarnedCents: summary.earnedCents,
    };
  });

  return NextResponse.json({ deals: dealsWithCommission });
});

export const POST = withAuth(async (req, auth) => {
  const parsed = createDealSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const body = parsed.data;

  const [school] = await db
    .select({ id: schools.id })
    .from(schools)
    .where(and(eq(schools.id, body.schoolId), eq(schools.tenantId, auth.tenant.id)));
  if (!school) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const [primaryContactRows, leadRows, ownerMembershipRows] = await Promise.all([
    body.primaryContactId
      ? db
          .select({ id: contacts.id })
          .from(contacts)
          .where(and(eq(contacts.id, body.primaryContactId), eq(contacts.tenantId, auth.tenant.id)))
      : Promise.resolve(null),
    body.leadId
      ? db
          .select({ id: leads.id })
          .from(leads)
          .where(and(eq(leads.id, body.leadId), eq(leads.tenantId, auth.tenant.id)))
      : Promise.resolve(null),
    body.ownerUserId
      ? db
          .select({ id: memberships.id })
          .from(memberships)
          .where(and(eq(memberships.userId, body.ownerUserId), eq(memberships.tenantId, auth.tenant.id)))
      : Promise.resolve(null),
  ]);

  if (body.primaryContactId && (!primaryContactRows || primaryContactRows.length === 0)) {
    return NextResponse.json({ error: "invalid_primary_contact" }, { status: 400 });
  }
  if (body.leadId && (!leadRows || leadRows.length === 0)) {
    return NextResponse.json({ error: "invalid_lead" }, { status: 400 });
  }
  if (body.ownerUserId && (!ownerMembershipRows || ownerMembershipRows.length === 0)) {
    return NextResponse.json({ error: "invalid_owner" }, { status: 400 });
  }

  const [deal] = await db
    .insert(deals)
    .values({
      tenantId: auth.tenant.id,
      schoolId: body.schoolId,
      leadId: body.leadId,
      ownerUserId: body.ownerUserId ?? auth.user.id,
      name: body.name,
      dealValueCents: body.dealValueCents,
      stage: body.stage,
      expectedCloseDate: body.expectedCloseDate,
      primaryContactId: body.primaryContactId,
    })
    .returning();

  await db.insert(dealStageHistory).values({
    tenantId: auth.tenant.id,
    dealId: deal.id,
    fromStage: null,
    toStage: deal.stage,
    changedByUserId: auth.user.id,
  });

  await emitActivity(auth.tenant.id, "deal_stage_changed", `Deal created: ${deal.name}`, {
    schoolId: deal.schoolId,
    leadId: deal.leadId ?? undefined,
    meta: { dealId: deal.id, toStage: deal.stage },
  });

  return NextResponse.json({ deal });
});
