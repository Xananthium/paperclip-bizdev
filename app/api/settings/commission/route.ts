import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { tenants } from "@/db/schema";
import { withOwner } from "@/auth/api";
import { isValidUsStateCode } from "@/territory";

const saveSchema = z
  .object({
    /** Basis points of collected revenue owed to the rep. 0-10000 (0%-100%). */
    rateBps: z.number().int().min(0).max(10000).optional(),
    /** 2-letter US state codes this tenant sells into. Empty/absent means
     * national — see src/territory.ts's `isInTerritory` doc comment. */
    territoryStates: z.array(z.string()).optional(),
  })
  .refine((v) => v.rateBps !== undefined || v.territoryStates !== undefined, {
    message: "at least one field required",
  });

export const POST = withOwner(async (req, auth) => {
  if (auth.role !== "owner") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const parsed = saveSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const { rateBps, territoryStates } = parsed.data;

  let normalizedTerritoryStates: string[] | undefined;
  if (territoryStates !== undefined) {
    normalizedTerritoryStates = territoryStates.map((code) => code.trim().toUpperCase());
    const hasInvalidCode = territoryStates.some((code) => !isValidUsStateCode(code));
    if (hasInvalidCode) {
      return NextResponse.json({ error: "invalid_request" }, { status: 400 });
    }
  }

  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, auth.tenant.id));
  const settingsUpdate = { ...tenant.settings };
  if (rateBps !== undefined) settingsUpdate.commissionRateBps = rateBps;
  if (normalizedTerritoryStates !== undefined) settingsUpdate.territoryStates = normalizedTerritoryStates;

  await db.update(tenants).set({ settings: settingsUpdate }).where(eq(tenants.id, auth.tenant.id));

  return NextResponse.json({
    ok: true,
    ...(rateBps !== undefined ? { commissionRateBps: rateBps } : {}),
    ...(normalizedTerritoryStates !== undefined ? { territoryStates: normalizedTerritoryStates } : {}),
  });
});
