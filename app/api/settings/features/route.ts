import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { tenants } from "@/db/schema";
import { withAuth } from "@/auth/api";

const saveSchema = z.object({
  buyerIntent: z.boolean(),
});

/** Grant or revoke a paid capability on this workspace.
 *
 * Owner-only. In a hosted/multi-tenant deployment this endpoint is the seam
 * where billing would sit — the flag is written here today, but the check
 * that the tenant is entitled to write it belongs upstream of this handler
 * once there is a billing system to ask. */
export const POST = withAuth(async (req, auth) => {
  if (auth.role !== "owner") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const parsed = saveSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, auth.tenant.id));
  const settingsUpdate = {
    ...tenant.settings,
    features: { ...tenant.settings.features, buyerIntent: parsed.data.buyerIntent },
  };

  await db.update(tenants).set({ settings: settingsUpdate }).where(eq(tenants.id, auth.tenant.id));

  return NextResponse.json({ ok: true, features: settingsUpdate.features });
});
