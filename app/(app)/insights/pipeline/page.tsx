import { notFound, redirect } from "next/navigation";
import { and, asc, eq, gte } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { insightsPipelineDaily } from "@/db/schema";
import { insightsEnabled } from "@/entitlements";
import { AsOf, Definitions, InsightsNav, Widget, WidgetError } from "../_components/InsightsShell";
import { Stat } from "../../_components/charts/Stat";
import { BarList } from "../../_components/charts/BarList";
import { Funnel } from "../../_components/charts/Funnel";
import { LineChart } from "../../_components/charts/LineChart";
import { barsOf, definitionsFor, runSpec, statOf } from "../_lib";

export const dynamic = "force-dynamic";

const LEAD_FUNNEL_ORDER = [
  "new",
  "crawled",
  "qualified",
  "contacts_found",
  "drafted",
  "approved",
  "sent",
  "replied",
  "won",
] as const;

const OPEN_STAGE_ORDER = [
  "target",
  "qualified",
  "discovery",
  "stakeholder_map",
  "program_design",
  "budget_procurement",
  "proposal_pilot",
  "contract_review",
] as const;

export default async function PipelineInsightsPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  if (!insightsEnabled(auth.tenant.settings)) notFound();

  const [leadStages, pipelineValue, winRate, wonValue, collections, byStage, conversion, trendRows] =
    await Promise.all([
      runSpec(auth, {
        data_source: "leads",
        measures: [{ metric: "lead_count", alias: "count" }],
        dimensions: [{ field: "lead_stage" }],
        time_range: { mode: "all_time" },
      }),
      runSpec(auth, { data_source: "deals", measures: [{ metric: "pipeline_open_value" }], time_range: { mode: "all_time" } }),
      runSpec(auth, {
        data_source: "deals",
        measures: [{ metric: "win_rate" }],
        time_range: { mode: "relative", relative_period: "last_90d" },
      }),
      runSpec(auth, {
        data_source: "deals",
        measures: [{ metric: "won_value" }],
        time_range: { mode: "relative", relative_period: "last_90d" },
      }),
      runSpec(auth, {
        data_source: "deal_collections",
        measures: [{ metric: "collections_total" }],
        time_range: { mode: "relative", relative_period: "last_90d" },
      }),
      runSpec(auth, {
        data_source: "deals",
        measures: [{ metric: "pipeline_open_value", alias: "value" }],
        dimensions: [{ field: "deal_stage" }],
        time_range: { mode: "all_time" },
      }),
      runSpec(auth, {
        data_source: "deal_stage_history",
        measures: [{ metric: "stage_conversion" }],
        dimensions: [{ field: "to_stage" }],
        time_range: { mode: "relative", relative_period: "last_90d" },
      }),
      // Snapshot HISTORY only exists in the nightly rollup — a live query
      // cannot reconstruct the past.
      db
        .select({
          day: insightsPipelineDaily.day,
          stage: insightsPipelineDaily.stage,
          value: insightsPipelineDaily.openValueCents,
        })
        .from(insightsPipelineDaily)
        .where(
          and(
            eq(insightsPipelineDaily.tenantId, auth.tenant.id),
            gte(insightsPipelineDaily.day, new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10)),
          ),
        )
        .orderBy(asc(insightsPipelineDaily.day)),
    ]);

  const funnelStages = LEAD_FUNNEL_ORDER.map((stage) => {
    const row = leadStages.ok ? leadStages.envelope.rows.find((r) => r.dims.lead_stage === stage) : null;
    return { label: stage.replace(/_/g, " "), count: row?.measures.count?.value ?? 0 };
  });

  const stageValueRows = byStage.ok
    ? OPEN_STAGE_ORDER.flatMap((stage) => {
        const row = byStage.envelope.rows.find((r) => r.dims.deal_stage === stage);
        return row ? [{ label: stage.replace(/_/g, " "), value: row.measures.value?.value ?? 0 }] : [];
      })
    : [];

  const trendByDay = new Map<string, number>();
  for (const r of trendRows) {
    trendByDay.set(r.day, (trendByDay.get(r.day) ?? 0) + r.value);
  }
  const trendLabels = [...trendByDay.keys()].sort();
  const trendValues = trendLabels.map((d) => trendByDay.get(d) ?? 0);

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Funnel, fit &amp; pipeline</h1>
        <AsOf timezone={auth.tenant.settings.timezone} />
      </div>
      <InsightsNav active="/insights/pipeline" />

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Open pipeline" measure={statOf(pipelineValue, "pipeline_open_value")} format="currency_cents" directionality="up_is_good" />
        <Stat label="Win rate (90d closes)" measure={statOf(winRate, "win_rate")} format="percent" directionality="up_is_good" />
        <Stat label="Won value (90d)" measure={statOf(wonValue, "won_value")} format="currency_cents" directionality="up_is_good" />
        <Stat label="Collected (90d)" measure={statOf(collections, "collections_total")} format="currency_cents" directionality="up_is_good" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Widget question="Where do accounts sit in the journey?" drillHref="/leads" drillLabel="Open leads">
          <Funnel stages={funnelStages} emptyText="No leads yet." />
        </Widget>
        <Widget question="Where is the open money?" drillHref="/deals" drillLabel="Open deals">
          {byStage.ok ? (
            <BarList rows={stageValueRows} format="currency_cents" emptyText="No open deals." />
          ) : (
            <WidgetError error={byStage.error} />
          )}
        </Widget>
        <Widget question="Which stages do deals get stuck entering? (90d entries)">
          {conversion.ok ? (
            <BarList
              rows={barsOf(conversion, "to_stage", "stage_conversion").map((r) => ({
                ...r,
                label: r.label.replace(/_/g, " "),
              }))}
              format="percent"
              emptyText="No stage transitions in the last 90 days."
            />
          ) : (
            <WidgetError error={conversion.error} />
          )}
        </Widget>
        <Widget question="Is total open pipeline growing?">
          {trendLabels.length ? (
            <LineChart
              title="Open pipeline value by day (nightly snapshot)"
              labels={trendLabels}
              series={[{ label: "Open pipeline", values: trendValues, format: "currency_cents" }]}
            />
          ) : (
            <p className="py-6 text-center text-sm text-muted/70">
              The trend appears after the first nightly snapshot runs.
            </p>
          )}
        </Widget>
      </div>

      <Definitions
        items={definitionsFor([
          "lead_count",
          "pipeline_open_value",
          "win_rate",
          "won_value",
          "collections_total",
          "stage_conversion",
        ])}
      />
    </div>
  );
}
