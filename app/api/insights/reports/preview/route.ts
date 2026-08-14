import { NextResponse } from "next/server";
import { withAuth } from "@/auth/api";
import { requireInsights } from "@/insights/gate";
import { parseReportSpec } from "@/insights/spec";
import { runReport } from "@/insights/run";

/** Live preview for the builder: row_limit clamped to 100, 5s budget,
 * nothing saved. */
export const POST = withAuth(async (req, auth) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const body = await req.json().catch(() => null);
  const parsed = parseReportSpec(body?.spec ?? body);
  if (!parsed.ok) {
    return NextResponse.json({ error: "invalid_spec", issues: parsed.issues }, { status: 400 });
  }
  const spec = { ...parsed.spec, row_limit: Math.min(parsed.spec.row_limit, 100) };
  try {
    const envelope = await runReport(spec, {
      tenantId: auth.tenant.id,
      tenantTimezone: auth.tenant.settings.timezone,
      minLeadScoreToDraft: auth.tenant.settings.minLeadScoreToDraft,
      timeoutMs: 5_000,
    });
    return NextResponse.json({ envelope });
  } catch (err) {
    const validation = (err as { validation?: { errors: string[] } }).validation;
    if (validation) {
      return NextResponse.json({ error: "invalid_spec", issues: validation.errors }, { status: 422 });
    }
    if (/statement timeout/i.test(err instanceof Error ? err.message : "")) {
      return NextResponse.json({ error: "query_timeout" }, { status: 504 });
    }
    throw err;
  }
});
