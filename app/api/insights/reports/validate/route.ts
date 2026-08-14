import { NextResponse } from "next/server";
import { withAuth } from "@/auth/api";
import { requireInsights } from "@/insights/gate";
import { parseReportSpec } from "@/insights/spec";
import { validateSpec } from "@/insights/validate";

/** Validate only — never executes. Returns the normalized spec, errors, and
 * warnings so the builder can explain problems before running anything. */
export const POST = withAuth(async (req, auth) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const body = await req.json().catch(() => null);
  const parsed = parseReportSpec(body?.spec ?? body);
  if (!parsed.ok) {
    return NextResponse.json({ ok: false, errors: parsed.issues, warnings: [] });
  }
  const validation = validateSpec(parsed.spec);
  return NextResponse.json({
    ok: validation.ok,
    normalizedSpec: parsed.spec,
    errors: validation.errors,
    warnings: validation.warnings,
  });
});
