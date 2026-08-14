import { NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/auth/api";
import { emitAudit } from "@/audit/emit";
import { requireInsights } from "@/insights/gate";
import { draftSpecFromQuestion } from "@/insights/assistant";

const askSchema = z.object({ question: z.string().min(5).max(500) });

/** Natural language → draft ReportSpec. Returns the spec for the builder to
 * load — nothing runs or saves here. Every ask is audited (prompt + outcome)
 * per the blueprint's AI evaluation requirement. */
export const POST = withAuth(async (req, auth) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const parsed = askSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const result = await draftSpecFromQuestion(
    { id: auth.tenant.id, settings: auth.tenant.settings },
    parsed.data.question,
  );
  await emitAudit({
    tenantId: auth.tenant.id,
    eventType: "insight.assistant_used",
    entityType: "insight_assistant",
    entityId: auth.user.id,
    actorUserId: auth.user.id,
    payload: {
      question: parsed.data.question,
      ok: result.ok,
      reason: result.reason ?? null,
      dataSource: result.spec?.data_source ?? null,
      metrics: result.spec?.measures.map((m) => m.metric) ?? [],
    },
  });
  return NextResponse.json(result, { status: result.ok ? 200 : 422 });
});
