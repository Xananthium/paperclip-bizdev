import { notFound, redirect } from "next/navigation";
import { getAuth } from "@/auth/session";
import { insightsEnabled } from "@/entitlements";
import { AsOf, Definitions, InsightsNav, Widget, WidgetError } from "../_components/InsightsShell";
import { LegacyCalibration } from "../_components/LegacyCalibration";
import { Stat } from "../../_components/charts/Stat";
import { BarList } from "../../_components/charts/BarList";
import { Donut } from "../../_components/charts/Donut";
import { barsOf, definitionsFor, runSpec, statOf } from "../_lib";

export const dynamic = "force-dynamic";

export default async function ResearchInsightsPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  if (!insightsEnabled(auth.tenant.settings)) notFound();

  const [accounts, research, contactCov, freshness, bySignal, byEvidence] = await Promise.all([
    runSpec(auth, { data_source: "accounts", measures: [{ metric: "account_count" }], time_range: { mode: "all_time" } }),
    runSpec(auth, { data_source: "accounts", measures: [{ metric: "research_completion" }], time_range: { mode: "all_time" } }),
    runSpec(auth, { data_source: "accounts", measures: [{ metric: "contact_coverage" }], time_range: { mode: "all_time" } }),
    runSpec(auth, { data_source: "accounts", measures: [{ metric: "signal_freshness_coverage" }], time_range: { mode: "all_time" } }),
    runSpec(auth, {
      data_source: "signals",
      measures: [{ metric: "signals_detected" }],
      dimensions: [{ field: "signal_label" }],
      time_range: { mode: "relative", relative_period: "last_30d" },
      sort: [{ by: "signals_detected", dir: "desc" }],
      row_limit: 10,
    }),
    runSpec(auth, {
      data_source: "signals",
      measures: [{ metric: "signals_detected", alias: "count" }],
      dimensions: [{ field: "evidence_type" }],
      time_range: { mode: "relative", relative_period: "last_90d" },
    }),
  ]);

  const evidenceSlices = byEvidence.ok
    ? byEvidence.envelope.rows.map((r) => ({
        label: r.dims.evidence_type ?? "unknown",
        count: r.measures.count?.value ?? 0,
      }))
    : [];

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Research &amp; evidence health</h1>
        <AsOf timezone={auth.tenant.settings.timezone} />
      </div>
      <InsightsNav active="/insights/research" />

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Active accounts" measure={statOf(accounts, "account_count")} format="count" />
        <Stat label="Research completion" measure={statOf(research, "research_completion")} format="percent" directionality="up_is_good" />
        <Stat label="Verified contact coverage" measure={statOf(contactCov, "contact_coverage")} format="percent" directionality="up_is_good" />
        <Stat label="Fresh evidence coverage (30d)" measure={statOf(freshness, "signal_freshness_coverage")} format="percent" directionality="up_is_good" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Widget question="What evidence is the crawler finding? (30d)" drillHref="/leads" drillLabel="Open leads">
          {bySignal.ok ? (
            <BarList rows={barsOf(bySignal, "signal_label", "signals_detected")} format="count" emptyText="No visible signals detected in the last 30 days." />
          ) : (
            <WidgetError error={bySignal.error} />
          )}
        </Widget>
        <Widget question="How trustworthy is the evidence? (90d)" drillHref="/gaps" drillLabel="Needs research">
          <Donut slices={evidenceSlices} emptyText="No visible signals in the last 90 days." />
        </Widget>
      </div>

      <div className="mt-8 border-t border-edge pt-6">
        <h2 className="mb-1 text-lg font-semibold">What predicts wins</h2>
        <p className="mb-4 text-sm text-muted">
          The calibration loop: which evidence, sources, and tiers actually convert — counts always
          shown next to rates.
        </p>
        <LegacyCalibration />
      </div>

      <Definitions
        items={definitionsFor([
          "account_count",
          "research_completion",
          "contact_coverage",
          "signal_freshness_coverage",
          "signals_detected",
        ])}
      />
    </div>
  );
}
