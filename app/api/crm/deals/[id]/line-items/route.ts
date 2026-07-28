import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { deals, dealLineItems, products } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { loadLineItems, recomputeDealValue } from "@/deals/quote";
import { comboDiscountEarned, quoteTotals, type LineItemForQuote } from "@/deals/line-items";

const KIND_VALUES = [
  "sim_bundle",
  "computer_bundle",
  "service",
  "championship",
  "accessory",
  "discount",
] as const;

/** Either quote a catalog product (productId — price and name are snapshot
 * from the catalog server-side, never trusted from the client) or a one-off
 * custom line (name + kind + unitPriceCents). */
const addLineItemSchema = z
  .object({
    productId: z.string().uuid().optional(),
    quantity: z.number().int().min(1).max(999).optional(),
    name: z.string().min(2).max(200).optional(),
    kind: z.enum(KIND_VALUES).optional(),
    unitPriceCents: z.number().int().min(-10_000_000).max(10_000_000).optional(),
    note: z.string().max(1000).optional(),
  })
  .refine(
    (body) =>
      body.productId !== undefined ||
      (body.name !== undefined && body.kind !== undefined && body.unitPriceCents !== undefined),
    "either productId or name+kind+unitPriceCents is required",
  );

async function dealForTenant(dealId: string, tenantId: string) {
  const [deal] = await db
    .select({ id: deals.id })
    .from(deals)
    .where(and(eq(deals.id, dealId), eq(deals.tenantId, tenantId)));
  return deal ?? null;
}

export const GET = withAuth(async (_req, auth, params) => {
  if (!(await dealForTenant(params.id, auth.tenant.id))) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  const items = await loadLineItems(auth.tenant.id, params.id);
  const totals = quoteTotals(items as LineItemForQuote[]);
  return NextResponse.json({
    items,
    totals,
    comboDiscountEarned: comboDiscountEarned(items as LineItemForQuote[]),
  });
});

export const POST = withAuth(async (req, auth, params) => {
  if (!(await dealForTenant(params.id, auth.tenant.id))) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const parsed = addLineItemSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const body = parsed.data;
  const quantity = body.quantity ?? 1;

  let values: typeof dealLineItems.$inferInsert;

  if (body.productId) {
    const [product] = await db
      .select()
      .from(products)
      .where(and(eq(products.id, body.productId), eq(products.tenantId, auth.tenant.id)));
    if (!product) return NextResponse.json({ error: "unknown_product" }, { status: 400 });

    values = {
      tenantId: auth.tenant.id,
      dealId: params.id,
      productId: product.id,
      sku: product.sku,
      name: product.name,
      kind: product.kind,
      quantity,
      // Snapshot: a later catalog re-price must not rewrite this quote.
      unitPriceCents: product.listPriceCents,
      sortOrder: product.sortOrder,
      note: body.note,
    };
  } else {
    values = {
      tenantId: auth.tenant.id,
      dealId: params.id,
      name: body.name!,
      kind: body.kind!,
      quantity,
      unitPriceCents: body.unitPriceCents!,
      sortOrder: 100,
      note: body.note,
    };
  }

  const [item] = await db.insert(dealLineItems).values(values).returning();
  const totals = await recomputeDealValue(auth.tenant.id, params.id);

  return NextResponse.json({ item, totals });
});
