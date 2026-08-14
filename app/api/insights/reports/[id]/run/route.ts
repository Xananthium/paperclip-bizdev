import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { reportDefinitions, reportVersions } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { requireInsights } from "@/insights/gate";
import { runReport } from "@/insights/run";
import { getMetric } from "@/insights/metrics/catalog";
import type { RunWarning } from "@/insights/types";

/** Run a saved report (current version, or ?version=n). Metric definitions
 * always execute from the LIVE catalog; the frozen metricVersions are
 * provenance — drift adds a warning instead of running dead code. */
export const POST = withAuth(async (req, auth, params) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  const [report] = await db
    .select()
    .from(reportDefinitions)
    .where(and(eq(reportDefinitions.id, params.id), eq(reportDefinitions.tenantId, auth.tenant.id)));
  if (!report) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const url = new URL(req.url);
  const versionParam = url.searchParams.get("version");
  const [version] = versionParam
    ? await db
        .select()
        .from(reportVersions)
        .where(and(eq(reportVersions.reportId, report.id), eq(reportVersions.version, Number(versionParam))))
    : await db
        .select()
        .from(reportVersions)
        .where(eq(reportVersions.id, report.currentVersionId ?? ""));
  if (!version) return NextResponse.json({ error: "version_not_found" }, { status: 404 });

  try {
    const envelope = await runReport(version.spec, {
      tenantId: auth.tenant.id,
      tenantTimezone: auth.tenant.settings.timezone,
      minLeadScoreToDraft: auth.tenant.settings.minLeadScoreToDraft,
      timeoutMs: 10_000,
    });
    const drifted = Object.entries(version.metricVersions).filter(
      ([key, frozen]) => getMetric(key)?.version !== frozen,
    );
    if (drifted.length) {
      const warning: RunWarning = {
        code: "metric_definition_changed",
        message: `Definitions changed since this version was saved: ${drifted.map(([k]) => k).join(", ")} — results use the current definitions.`,
      };
      envelope.warnings.push(warning);
    }
    return NextResponse.json({ envelope, reportVersion: version.version });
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
