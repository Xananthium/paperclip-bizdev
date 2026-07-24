import { NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/auth/api";
import { buildPipelineReport } from "@/deals/pipeline-report";

const querySchema = z.object({
  territory: z.enum(["in", "out", "all"]).default("all"),
  repId: z.uuid().optional(),
});

export const GET = withAuth(async (req, auth) => {
  const { searchParams } = new URL(req.url);
  const parsed = querySchema.safeParse({
    territory: searchParams.get("territory") ?? undefined,
    repId: searchParams.get("repId") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const report = await buildPipelineReport(
    auth.tenant.id,
    auth.tenant.settings.territoryStates,
    parsed.data.territory,
    parsed.data.repId,
  );

  return NextResponse.json(report);
});
