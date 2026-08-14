import { notFound, redirect } from "next/navigation";
import { and, desc, eq, sql as dsql } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { jobs, insightsEmailDaily, insightsFunnelDaily } from "@/db/schema";
import { insightsEnabled } from "@/entitlements";
import { AsOf, Definitions, InsightsNav, Widget } from "../_components/InsightsShell";
import { Stat } from "../../_components/charts/Stat";
import { definitionsFor, runSpec, statOf } from "../_lib";

export const dynamic = "force-dynamic";

/** "Can users trust the numbers?" — queue depth, failures, rollup
 * freshness. The page that explains a flat chart before anyone has to ask. */
export default async function DataHealthPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  if (!insightsEnabled(auth.tenant.settings)) notFound();

  const [pendingRow, failedRows, emailFresh, funnelFresh, aiUse, recentFailed] = await Promise.all([
    db
      .select({ count: dsql<number>`count(*)::int` })
      .from(jobs)
      .where(and(eq(jobs.tenantId, auth.tenant.id), eq(jobs.status, "pending"))),
    db
      .select({ count: dsql<number>`count(*)::int` })
      .from(jobs)
      .where(and(eq(jobs.tenantId, auth.tenant.id), eq(jobs.status, "failed"))),
    db
      .select({ day: dsql<string>`max(${insightsEmailDaily.day})` })
      .from(insightsEmailDaily)
      .where(eq(insightsEmailDaily.tenantId, auth.tenant.id)),
    db
      .select({ day: dsql<string>`max(${insightsFunnelDaily.day})` })
      .from(insightsFunnelDaily)
      .where(eq(insightsFunnelDaily.tenantId, auth.tenant.id)),
    runSpec(auth, {
      data_source: "ai_usage",
      measures: [{ metric: "ai_requests" }],
      time_range: { mode: "relative", relative_period: "last_30d" },
    }),
    db
      .select({ type: jobs.type, lastError: jobs.lastError, createdAt: jobs.createdAt })
      .from(jobs)
      .where(and(eq(jobs.tenantId, auth.tenant.id), eq(jobs.status, "failed")))
      .orderBy(desc(jobs.createdAt))
      .limit(8),
  ]);

  const rollupDay = emailFresh[0]?.day ?? null;
  const funnelDay = funnelFresh[0]?.day ?? null;

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Data health</h1>
        <AsOf timezone={auth.tenant.settings.timezone} />
      </div>
      <InsightsNav active="/insights/health" />

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Jobs waiting" measure={{ value: pendingRow[0]?.count ?? 0 }} format="count" hint="pipeline queue" />
        <Stat
          label="Jobs failed"
          measure={{ value: failedRows[0]?.count ?? 0 }}
          format="count"
          directionality="down_is_good"
        />
        <Stat
          label="Email rollup through"
          measure={{ value: null }}
          hint={rollupDay ?? "never — first nightly run pending"}
        />
        <Stat label="AI requests (30d)" measure={statOf(aiUse, "ai_requests")} format="count" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Widget question="Are the nightly rollups current?">
          <ul className="flex flex-col gap-2 text-sm">
            <li className="flex justify-between border-b border-edge/40 pb-2">
              <span>Email daily rollup</span>
              <span className={rollupDay ? "text-teal" : "text-muted"}>{rollupDay ?? "never run"}</span>
            </li>
            <li className="flex justify-between border-b border-edge/40 pb-2">
              <span>Funnel / pipeline snapshot</span>
              <span className={funnelDay ? "text-teal" : "text-muted"}>{funnelDay ?? "never run"}</span>
            </li>
            <li className="pt-1 text-xs text-muted/70">
              Rollups run nightly at 00:30 ({auth.tenant.settings.timezone ?? "America/New_York"}).
              Snapshot trend charts need at least one run.
            </li>
          </ul>
        </Widget>
        <Widget question="What has failed recently?" drillHref="/activity" drillLabel="Live activity">
          {recentFailed.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted/70">No failed jobs. 🎉</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {recentFailed.map((j, i) => (
                <li key={i} className="border-b border-edge/40 pb-2">
                  <span className="font-medium">{j.type}</span>
                  <span className="ml-2 text-xs text-muted">{j.createdAt.toLocaleString()}</span>
                  {j.lastError && <div className="mt-0.5 text-xs text-danger/80">{j.lastError.slice(0, 120)}</div>}
                </li>
              ))}
            </ul>
          )}
        </Widget>
      </div>

      <Definitions items={definitionsFor(["ai_requests"])} />
    </div>
  );
}
