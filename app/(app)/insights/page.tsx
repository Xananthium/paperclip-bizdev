import { redirect } from "next/navigation";
import { getAuth } from "@/auth/session";
import { insightsEnabled } from "@/entitlements";
import { LegacyCalibration } from "./_components/LegacyCalibration";
import { AsOf, Definitions, InsightsNav, Widget, WidgetError } from "./_components/InsightsShell";
import { Stat } from "../_components/charts/Stat";
import { LineChart } from "../_components/charts/LineChart";
import { BarList } from "../_components/charts/BarList";
import { barsOf, definitionsFor, runSpec, seriesOf, statOf } from "./_lib";

export const dynamic = "force-dynamic";

/** /insights: tenants WITH the insights feature get the new reporting area;
 * everyone else keeps the original calibration page byte-for-byte. */
export default async function InsightsOverviewPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  if (!insightsEnabled(auth.tenant.settings)) return <LegacyCalibration />;

  const range30 = { mode: "relative" as const, relative_period: "last_30d" as const };
  const [sends, replyRate, positive, qualified, pipeline, wonMtd, weekly, states] = await Promise.all([
    runSpec(auth, {
      data_source: "emails",
      measures: [{ metric: "emails_sent" }],
      time_range: range30,
      comparison: "previous_period",
    }),
    runSpec(auth, {
      data_source: "emails",
      measures: [{ metric: "unique_reply_rate" }],
      time_range: range30,
      comparison: "previous_period",
    }),
    runSpec(auth, {
      data_source: "emails",
      measures: [{ metric: "positive_reply_rate" }],
      time_range: range30,
    }),
    runSpec(auth, {
      data_source: "leads",
      measures: [{ metric: "qualified_lead_count" }],
      time_range: { mode: "all_time" },
    }),
    runSpec(auth, {
      data_source: "deals",
      measures: [{ metric: "pipeline_open_value" }],
      time_range: { mode: "all_time" },
    }),
    runSpec(auth, {
      data_source: "deals",
      measures: [{ metric: "won_value" }],
      time_range: { mode: "relative", relative_period: "mtd" },
    }),
    runSpec(auth, {
      data_source: "emails",
      measures: [{ metric: "emails_sent" }, { metric: "unique_reply_rate" }],
      dimensions: [{ field: "sent_at", date_grain: "week" }],
      time_range: { mode: "relative", relative_period: "last_90d" },
    }),
    runSpec(auth, {
      data_source: "emails",
      measures: [{ metric: "unique_reply_rate" }],
      dimensions: [{ field: "state" }],
      time_range: range30,
      sort: [{ by: "unique_reply_rate", dir: "desc" }],
      row_limit: 8,
    }),
  ]);

  const weeklyData = seriesOf(weekly, "sent_at", ["emails_sent", "unique_reply_rate"]);
  const warnings = [weekly, replyRate].flatMap((r) => (r.ok ? r.envelope.warnings : []));

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Insights</h1>
        <AsOf timezone={auth.tenant.settings.timezone} />
      </div>
      <InsightsNav active="/insights" />

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        <Stat label="Emails sent (30d)" measure={statOf(sends, "emails_sent")} format="count" />
        <Stat
          label="Reply rate, people (30d)"
          measure={statOf(replyRate, "unique_reply_rate")}
          format="percent"
          directionality="up_is_good"
        />
        <Stat
          label="Positive replies (30d)"
          measure={statOf(positive, "positive_reply_rate")}
          format="percent"
          directionality="up_is_good"
        />
        <Stat label="Qualified leads" measure={statOf(qualified, "qualified_lead_count")} format="count" />
        <Stat
          label="Open pipeline"
          measure={statOf(pipeline, "pipeline_open_value")}
          format="currency_cents"
          directionality="up_is_good"
        />
        <Stat
          label="Won this month"
          measure={statOf(wonMtd, "won_value")}
          format="currency_cents"
          directionality="up_is_good"
        />
      </div>

      {warnings.length > 0 && (
        <div className="mb-4 rounded-md border border-warning/40 bg-warning/10 px-4 py-2 text-xs text-warning">
          {[...new Set(warnings.map((w) => w.message))].join(" · ")}
        </div>
      )}

      <div className="grid gap-4 lg:grid--cols-2 lg:grid-cols-2">
        <Widget question="Is outreach volume turning into conversations?" drillHref="/outreach">
          {weekly.ok ? (
            <LineChart
              title="Weekly sends and reply rate, last 90 days"
              labels={weeklyData.labels}
              series={[
                { label: "Emails sent", values: weeklyData.series[0].values, format: "count" },
                { label: "Reply rate (people)", values: weeklyData.series[1].values, format: "percent" },
              ]}
            />
          ) : (
            <WidgetError error={weekly.error} />
          )}
        </Widget>
        <Widget question="Where are conversations happening?" drillHref="/leads" drillLabel="Open leads">
          {states.ok ? (
            <BarList rows={barsOf(states, "state", "unique_reply_rate")} format="percent" />
          ) : (
            <WidgetError error={states.error} />
          )}
        </Widget>
      </div>

      <Definitions
        items={definitionsFor([
          "emails_sent",
          "unique_reply_rate",
          "positive_reply_rate",
          "qualified_lead_count",
          "pipeline_open_value",
          "won_value",
        ])}
      />
    </div>
  );
}
