import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { tenants } from "@/db/schema";
import { withOwner } from "@/auth/api";
import { isBetaTenant } from "@/entitlements";

const saveSchema = z.object({
  buyerIntent: z.boolean().optional(),
  insights: z.boolean().optional(),
});

/** Grant or revoke a paid capability on this workspace.
 *
 * Owner-only. In a hosted/multi-tenant deployment this endpoint is the seam
 * where billing would sit — the flag is written here today, but the check
 * that the tenant is entitled to write it belongs upstream of this handler
 * once there is a billing system to ask. */
export const POST = withOwner(async (req, auth) => {
  if (auth.role !== "owner") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const parsed = saveSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, auth.tenant.id));

  // Defence in depth: the entitlement layer already ignores per-feature
  // flags for a beta tenant, but refusing the write here means the stored
  // state can never disagree with what the tenant actually gets.
  if (
    isBetaTenant(tenant.settings) &&
    (parsed.data.buyerIntent === false || parsed.data.insights === false)
  ) {
    return NextResponse.json(
      { error: "beta_tenant_cannot_be_downgraded" },
      { status: 409 },
    );
  }

  const settingsUpdate = {
    ...tenant.settings,
    features: {
      ...tenant.settings.features,
      ...(parsed.data.buyerIntent !== undefined ? { buyerIntent: parsed.data.buyerIntent } : {}),
      ...(parsed.data.insights !== undefined ? { insights: parsed.data.insights } : {}),
    },
  };

  await db.update(tenants).set({ settings: settingsUpdate }).where(eq(tenants.id, auth.tenant.id));

  return NextResponse.json({ ok: true, features: settingsUpdate.features });
});
