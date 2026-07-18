import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { tenants } from "@/db/schema";
import { withAuth } from "@/auth/api";

const HEX = /^#[0-9a-fA-F]{6}$/;

const bodySchema = z.object({
  productName: z.string().max(80).optional(),
  primaryColor: z.string().regex(HEX).optional(),
  accentTeal: z.string().regex(HEX).optional(),
  accentAmber: z.string().regex(HEX).optional(),
  accentMagenta: z.string().regex(HEX).optional(),
  logoUrl: z.string().url().max(500).optional().or(z.literal("")),
  postalAddress: z.string().max(300).optional(),
  dailySendCap: z.number().int().min(1).max(500).optional(),
  draftScoreThreshold: z.number().int().min(0).max(100).optional(),
});

/** Lighten a hex color toward white — used for hover states so a single
 * brand pick yields a coherent pair. */
function lighten(hex: string, amount = 0.25): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(c + (255 - c) * amount);
  const r = mix((n >> 16) & 255);
  const g = mix((n >> 8) & 255);
  const b = mix(n & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}

export const PATCH = withAuth(async (req, auth) => {
  if (auth.role !== "owner") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const { dailySendCap, draftScoreThreshold, accentTeal, accentAmber, accentMagenta, ...brandingPatch } = parsed.data;

  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, auth.tenant.id));

  // Color picks become live theme tokens (the tenant override mechanism).
  const theme = { ...(tenant.branding.theme ?? {}) };
  if (parsed.data.primaryColor) {
    theme.primary = parsed.data.primaryColor;
    theme["primary-hi"] = lighten(parsed.data.primaryColor);
  }
  if (accentTeal) theme.teal = accentTeal;
  if (accentAmber) theme.amber = accentAmber;
  if (accentMagenta) theme.magenta = accentMagenta;

  const [updated] = await db
    .update(tenants)
    .set({
      branding: { ...tenant.branding, ...brandingPatch, theme },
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
