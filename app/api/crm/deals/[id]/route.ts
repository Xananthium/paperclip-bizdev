import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { deals, dealStageHistory, dealCollections, schools, contacts, memberships } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { emitActivity } from "@/activity/emit";
import { emitAudit } from "@/audit/emit";
import { validateStageMove, type DealStageCheckInput } from "@/deals/transitions";
import { dealCommissionSummary, type CollectionForCommission } from "@/deals/commission";
import { rollProtectionActivity } from "@/deals/roll-protection";
import { enqueueJob } from "@/worker/queue";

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

type DealStageValue = (typeof DEAL_STAGE_VALUES)[number];

function isValidDateString(value: string): boolean {
  return !Number.isNaN(Date.parse(value));
}

const patchDealSchema = z.object({
  stage: z.enum(DEAL_STAGE_VALUES).optional(),
  name: z.string().min(2).max(200).optional(),
  dealValueCents: z.number().int().min(0).optional(),
  amountConfidence: z.enum(["estimated", "quoted", "committed"]).optional(),
  expectedCloseDate: z
    .string()
    .refine(isValidDateString, "invalid date")
    .nullable()
    .optional(),
  primaryContactId: z.string().uuid().nullable().optional(),
  nextStep: z.string().max(2000).nullable().optional(),
  nextStepDueAt: z
    .string()
    .refine(isValidDateString, "invalid datetime")
    .nullable()
    .optional(),
  lossReason: z
    .enum(["no_budget", "lost_to_competitor", "no_decision", "timing", "disqualified", "other"])
    .nullable()
    .optional(),
  ownerUserId: z.string().uuid().nullable().optional(),
});

type DealPatchFields = Partial<
  Pick<
    typeof deals.$inferInsert,
    | "name"
    | "dealValueCents"
    | "amountConfidence"
    | "expectedCloseDate"
    | "primaryContactId"
    | "nextStep"
    | "nextStepDueAt"
    | "lossReason"
    | "ownerUserId"
  >
>;

/** Builds the non-stage patch fields shared by both PATCH branches (stage
 * change or plain field edit). `nextStepDueAt` needs a string -> Date
 * conversion since the column is a timestamptz; every other field passes
 * through as-is. */
function buildPatchFields(body: z.infer<typeof patchDealSchema>): DealPatchFields {
  const patch: DealPatchFields = {};
  if (body.name !== undefined) patch.name = body.name;
  if (body.dealValueCents !== undefined) patch.dealValueCents = body.dealValueCents;
  if (body.amountConfidence !== undefined) patch.amountConfidence = body.amountConfidence;
  if (body.expectedCloseDate !== undefined) patch.expectedCloseDate = body.expectedCloseDate;
  if (body.primaryContactId !== undefined) patch.primaryContactId = body.primaryContactId;
  if (body.nextStep !== undefined) patch.nextStep = body.nextStep;
  if (body.nextStepDueAt !== undefined) {
    patch.nextStepDueAt = body.nextStepDueAt === null ? null : new Date(body.nextStepDueAt);
  }
  if (body.lossReason !== undefined) patch.lossReason = body.lossReason;
  if (body.ownerUserId !== undefined) patch.ownerUserId = body.ownerUserId;
  return patch;
}

export const GET = withAuth(async (_req, auth, params) => {
  const [deal] = await db
    .select()
    .from(deals)
    .where(and(eq(deals.id, params.id), eq(deals.tenantId, auth.tenant.id)));
  if (!deal) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const [school, stageHistory, collections] = await Promise.all([
    db.select().from(schools).where(eq(schools.id, deal.schoolId)).then((rows) => rows[0] ?? null),
    db
      .select()
      .from(dealStageHistory)
      .where(and(eq(dealStageHistory.dealId, deal.id), eq(dealStageHistory.tenantId, auth.tenant.id)))
      .orderBy(desc(dealStageHistory.createdAt)),
    db
      .select()
      .from(dealCollections)
      .where(and(eq(dealCollections.dealId, deal.id), eq(dealCollections.tenantId, auth.tenant.id)))
      .orderBy(desc(dealCollections.collectedAt)),
  ]);

  const primaryContact = deal.primaryContactId
    ? ((
        await db
          .select()
          .from(contacts)
          .where(and(eq(contacts.id, deal.primaryContactId), eq(contacts.tenantId, auth.tenant.id)))
      )[0] ?? null)
    : null;

  const collectionsForCommission: CollectionForCommission[] = collections.map((collection) => ({
    amountCents: collection.amountCents,
    commissionRateSnapshotBps: collection.commissionRateSnapshotBps,
    commissionPaidCents: collection.commissionPaidCents,
  }));
  const fallbackRateBps = auth.tenant.settings.commissionRateBps ?? 2000;
  const commissionSummary = dealCommissionSummary(collectionsForCommission, fallbackRateBps);

  return NextResponse.json({
    deal,
    school,
    stageHistory,
    collections,
    primaryContact,
    commissionSummary,
  });
});

export const PATCH = withAuth(async (req, auth, params) => {
  const parsed = patchDealSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const body = parsed.data;

  const [current] = await db
    .select()
    .from(deals)
    .where(and(eq(deals.id, params.id), eq(deals.tenantId, auth.tenant.id)));
  if (!current) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const [primaryContactRows, ownerMembershipRows] = await Promise.all([
    body.primaryContactId
      ? db
          .select({ id: contacts.id })
          .from(contacts)
          .where(and(eq(contacts.id, body.primaryContactId), eq(contacts.tenantId, auth.tenant.id)))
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
  if (body.ownerUserId && (!ownerMembershipRows || ownerMembershipRows.length === 0)) {
    return NextResponse.json({ error: "invalid_owner" }, { status: 400 });
  }

  if (body.stage !== undefined && body.stage !== current.stage) {
    const toStage: DealStageValue = body.stage;
    const candidate: DealStageCheckInput = {
      stage: current.stage,
      dealValueCents: body.dealValueCents ?? current.dealValueCents,
      primaryContactId:
        body.primaryContactId !== undefined ? body.primaryContactId : current.primaryContactId,
      lossReason: body.lossReason !== undefined ? body.lossReason : current.lossReason,
    };
    const result = validateStageMove(candidate, toStage);
    if (!result.ok) {
      return NextResponse.json(
        { error: "invalid_stage_move", missing: result.missing },
        { status: 422 },
      );
    }

    const updateValues: DealPatchFields &
      Partial<Pick<typeof deals.$inferInsert, "stage" | "wonAt" | "lostAt" | "updatedAt">> = {
      ...buildPatchFields(body),
      stage: toStage,
      updatedAt: new Date(),
    };
    if (toStage === "closed_won") updateValues.wonAt = new Date();
    if (toStage === "closed_lost") updateValues.lostAt = new Date();

    const [updated] = await db
      .update(deals)
      .set(updateValues)
      .where(and(eq(deals.id, params.id), eq(deals.tenantId, auth.tenant.id)))
      .returning();
    if (!updated) return NextResponse.json({ error: "not_found" }, { status: 404 });

    await db.insert(dealStageHistory).values({
      tenantId: auth.tenant.id,
      dealId: updated.id,
      fromStage: current.stage,
      toStage: updated.stage,
      changedByUserId: auth.user.id,
    });

    await emitAudit({
      tenantId: auth.tenant.id,
      eventType: "deal.stage_changed",
      entityType: "deal",
      entityId: updated.id,
      actorUserId: auth.user.id,
      payload: { fromStage: current.stage, toStage: updated.stage },
    });

    await emitActivity(
      auth.tenant.id,
      "deal_stage_changed",
      `${updated.name}: ${current.stage} → ${updated.stage}`,
      {
        schoolId: updated.schoolId,
        leadId: updated.leadId ?? undefined,
        meta: { dealId: updated.id, fromStage: current.stage, toStage: updated.stage },
      },
    );

    await rollProtectionActivity(auth.tenant.id, updated.schoolId);

    // A closed deal changes the lead itself: won → relationship points +
    // the duplicate-opportunity gate lifts; lost → the prior-history
    // relationship path. Without this the score lags until something
    // unrelated happens to rescore the school.
    if (toStage === "closed_won" || toStage === "closed_lost") {
      await enqueueJob(auth.tenant.id, "score_lead", { schoolId: updated.schoolId }, {
        dedupeKey: `score_lead:${updated.schoolId}:deal:${updated.id}:${toStage}`,
      });
    }

    return NextResponse.json({ deal: updated });
  }

  const patchFields = buildPatchFields(body);
  const [updated] = await db
    .update(deals)
    .set({ ...patchFields, updatedAt: new Date() })
    .where(and(eq(deals.id, params.id), eq(deals.tenantId, auth.tenant.id)))
    .returning();
  if (!updated) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ deal: updated });
});
