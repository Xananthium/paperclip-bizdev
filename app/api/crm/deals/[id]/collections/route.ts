import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { deals, dealCollections } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { emitActivity } from "@/activity/emit";
import { rollProtectionActivity } from "@/deals/roll-protection";

function isValidDateString(value: string): boolean {
  return !Number.isNaN(Date.parse(value));
}

const createCollectionSchema = z.object({
  amountCents: z.number().int().positive(),
  collectedAt: z.string().refine(isValidDateString, "invalid date"),
  excludedTaxCents: z.number().int().min(0).optional().default(0),
  excludedShippingCents: z.number().int().min(0).optional().default(0),
  excludedPassthroughCents: z.number().int().min(0).optional().default(0),
  method: z.enum(["check", "ach", "card", "po", "other"]).optional(),
  reference: z.string().max(500).optional(),
});

export const POST = withAuth(async (req, auth, params) => {
  const parsed = createCollectionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const body = parsed.data;

  const [deal] = await db
    .select()
    .from(deals)
    .where(and(eq(deals.id, params.id), eq(deals.tenantId, auth.tenant.id)));
  if (!deal) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const commissionRateSnapshotBps = auth.tenant.settings.commissionRateBps ?? 2000;

  const [collection] = await db
    .insert(dealCollections)
    .values({
      tenantId: auth.tenant.id,
      dealId: deal.id,
      amountCents: body.amountCents,
      collectedAt: body.collectedAt,
      excludedTaxCents: body.excludedTaxCents,
      excludedShippingCents: body.excludedShippingCents,
      excludedPassthroughCents: body.excludedPassthroughCents,
      method: body.method,
      reference: body.reference,
      commissionRateSnapshotBps,
    })
    .returning();

  await emitActivity(
    auth.tenant.id,
    "collection_recorded",
    `Collection recorded on ${deal.name}`,
    {
      schoolId: deal.schoolId,
      leadId: deal.leadId ?? undefined,
      meta: { dealId: deal.id, collectionId: collection.id, amountCents: collection.amountCents },
    },
  );

  await rollProtectionActivity(auth.tenant.id, deal.schoolId);

  return NextResponse.json({ collection });
});
