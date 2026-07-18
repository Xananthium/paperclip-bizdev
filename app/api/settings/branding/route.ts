import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { tenants } from "@/db/schema";
import { withAuth } from "@/auth/api";

const bodySchema = z.object({
  productName: z.string().max(80).optional(),
  primaryColor: z.string().max(20).optional(),
  logoUrl: z.string().url().max(500).optional().or(z.literal("")),
  postalAddress: z.string().max(300).optional(),
  dailySendCap: z.number().int().min(1).max(500).optional(),
  draftScoreThreshold: z.number().int().min(0).max(100).optional(),
});

export const PATCH = withAuth(async (req, auth) => {
  if (auth.role !== "owner") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const { dailySendCap, draftScoreThreshold, ...brandingPatch } = parsed.data;

  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, auth.tenant.id));
  const [updated] = await db
    .update(tenants)
    .set({
      branding: { ...tenant.branding, ...brandingPatch },
      settings: {
        ...tenant.settings,
        ...(dailySendCap !== undefined ? { dailySendCap } : {}),
        ...(draftScoreThreshold !== undefined ? { draftScoreThreshold } : {}),
      },
    })
    .where(eq(tenants.id, auth.tenant.id))
    .returning();
  return NextResponse.json({ tenant: updated });
});
