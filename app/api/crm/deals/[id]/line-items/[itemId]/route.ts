import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { dealLineItems } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { recomputeDealValue } from "@/deals/quote";

const patchLineItemSchema = z.object({
  quantity: z.number().int().min(1).max(999).optional(),
  unitPriceCents: z.number().int().min(-10_000_000).max(10_000_000).optional(),
  note: z.string().max(1000).nullable().optional(),
});

export const PATCH = withAuth(async (req, auth, params) => {
  const parsed = patchLineItemSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success || Object.keys(parsed.data).length === 0) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const [item] = await db
    .update(dealLineItems)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(
      and(
        eq(dealLineItems.id, params.itemId),
        eq(dealLineItems.dealId, params.id),
        eq(dealLineItems.tenantId, auth.tenant.id),
      ),
    )
    .returning();

  if (!item) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const totals = await recomputeDealValue(auth.tenant.id, params.id);
  return NextResponse.json({ item, totals });
});

export const DELETE = withAuth(async (_req, auth, params) => {
  const [item] = await db
    .delete(dealLineItems)
    .where(
      and(
        eq(dealLineItems.id, params.itemId),
        eq(dealLineItems.dealId, params.id),
        eq(dealLineItems.tenantId, auth.tenant.id),
      ),
    )
    .returning();

  if (!item) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const totals = await recomputeDealValue(auth.tenant.id, params.id);
  return NextResponse.json({ ok: true, totals });
});
