import { NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/auth/api";
import { buildCommissionStatement } from "@/deals/statements";
import { currentPeriod } from "@/deals/period";

const querySchema = z.object({
  period: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
  repId: z.uuid().optional(),
});

export const GET = withAuth(async (req, auth) => {
  const { searchParams } = new URL(req.url);
  const parsed = querySchema.safeParse({
    period: searchParams.get("period") ?? undefined,
    repId: searchParams.get("repId") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const period = parsed.data.period ?? currentPeriod();
  const fallbackRateBps = auth.tenant.settings.commissionRateBps ?? 2000;

  const { rows, totals } = await buildCommissionStatement(
    auth.tenant.id,
    period,
    fallbackRateBps,
    parsed.data.repId,
  );

  return NextResponse.json({ period, rows, totals });
});
