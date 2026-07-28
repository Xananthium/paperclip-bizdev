import { NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { products, PRODUCT_KINDS } from "@/db/schema";
import { withAuth } from "@/auth/api";

const KIND_VALUES = [
  "sim_bundle",
  "computer_bundle",
  "service",
  "championship",
  "accessory",
  "discount",
] as const;

const createProductSchema = z.object({
  sku: z
    .string()
    .min(2)
    .max(60)
    .regex(/^[A-Z0-9_]+$/, "sku must be upper snake case"),
  name: z.string().min(2).max(200),
  kind: z.enum(KIND_VALUES),
  listPriceCents: z.number().int().min(-10_000_000).max(10_000_000),
  priceNote: z.string().max(120).optional(),
  includes: z.array(z.string().max(200)).max(30).optional(),
  notes: z.string().max(2000).optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
});

export const GET = withAuth(async (req, auth) => {
  const url = new URL(req.url);
  const includeInactive = url.searchParams.get("all") === "1";

  const conditions = [eq(products.tenantId, auth.tenant.id)];
  if (!includeInactive) conditions.push(eq(products.active, true));

  const rows = await db
    .select()
    .from(products)
    .where(and(...conditions))
    .orderBy(asc(products.sortOrder), asc(products.name));

  return NextResponse.json({ products: rows, kinds: PRODUCT_KINDS });
});

export const POST = withAuth(async (req, auth) => {
  const parsed = createProductSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const body = parsed.data;

  try {
    const [product] = await db
      .insert(products)
      .values({
        tenantId: auth.tenant.id,
        sku: body.sku,
        name: body.name,
        kind: body.kind,
        listPriceCents: body.listPriceCents,
        priceNote: body.priceNote,
        includes: body.includes ?? [],
        notes: body.notes,
        sortOrder: body.sortOrder ?? 100,
      })
      .returning();
    return NextResponse.json({ product });
  } catch (err) {
    // products_tenant_sku_ux — that sku already exists for this tenant.
    if (err instanceof Error && "code" in err && (err as { code?: string }).code === "23505") {
      return NextResponse.json({ error: "duplicate_sku" }, { status: 409 });
    }
    throw err;
  }
});
