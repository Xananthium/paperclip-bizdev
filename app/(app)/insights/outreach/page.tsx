import { notFound, redirect } from "next/navigation";
import { getAuth } from "@/auth/session";
import { insightsEnabled } from "@/entitlements";
import { AsOf, Definitions, InsightsNav, Widget, WidgetError } from "../_components/InsightsShell";
import { Stat } from "../../_components/charts/Stat";
import { LineChart } from "../../_components/charts/LineChart";
import { BarList } from "../../_components/charts/BarList";
import { Donut } from "../../_components/charts/Donut";
import { barsOf, definitionsFor, runSpec, seriesOf, statOf } from "../_lib";

export const dynamic = "force-dynamic";

export default async function OutreachInsightsPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  if (!insightsEnabled(auth.tenant.settings)) notFound();

  const range30 = { mode: "relative" as const, relative_period: "last_30d" as const };
  const [sent, people, replyRate, positive, optOut, weekly, bySteps, byTemplate, sentimentMix, openRate] =
    await Promise.all([
      runSpec(auth, { data_source: "emails", measures: [{ metric: "emails_sent" }], time_range: range30, comparison: "previous_period" }),
      runSpec(auth, { data_source: "emails", measures: [{ metric: "unique_contacts_emailed" }], time_range: range30, comparison: "previous_period" }),
      runSpec(auth, { data_source: "emails", measures: [{ metric: "unique_reply_rate" }], time_range: range30, comparison: "previous_period" }),
      runSpec(auth, { data_source: "emails", measures: [{ metric: "positive_reply_rate" }], time_range: range30 }),
      runSpec(auth, { data_source: "emails", measures: [{ metric: "opt_out_rate" }], time_range: range30 }),
      runSpec(auth, {
        data_source: "emails",
        measures: [{ metric: "emails_sent" }, { metric: "unique_reply_rate" }],
        dimensions: [{ field: "sent_at", date_grain: "week" }],
        time_range: { mode: "relative", relative_period: "last_90d" },
      }),
      runSpec(auth, {
        data_source: "emails",
        measures: [{ metric: "reply_rate" }],
        dimensions: [{ field: "sequence_step" }],
        time_range: { mode: "relative", relative_period: "last_90d" },
        sort: [{ by: "sequence_step", dir: "asc" }],
      }),
      runSpec(auth, {
        data_source: "emails",
        measures: [{ metric: "reply_rate" }],
        dimensions: [{ field: "template" }],
        time_range: { mode: "relative", relative_period: "last_90d" },
        sort: [{ by: "reply_rate", dir: "desc" }],
        row_limit: 10,
      }),
      runSpec(auth, {
        data_source: "emails",
        measures: [{ metric: "unique_contacts_emailed", alias: "contacts" }],
        dimensions: [{ field: "reply_sentiment" }],
        time_range: { mode: "relative", relative_period: "last_90d" },
        filters: { op: "not_null", field: "replied_at" },
      }),
      runSpec(auth, { data_source: "emails", measures: [{ metric: "open_rate" }], time_range: range30 }),
    ]);

  const weeklyData = seriesOf(weekly, "sent_at", ["emails_sent", "unique_reply_rate"]);
  const sentimentSlices = sentimentMix.ok
    ? sentimentMix.envelope.rows.map((r) => ({
        label: r.dims.reply_sentiment ?? "unclassified",
        count: r.measures.contacts?.value ?? 0,
      }))
    : [];

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Outreach performance</h1>
        <AsOf timezone={auth.tenant.settings.timezone} />
      </div>
      <InsightsNav active="/insights/outreach" />

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Emails sent (30d)" measure={statOf(sent, "emails_sent")} format="count" />
        <Stat label="People reached (30d)" measure={statOf(people, "unique_contacts_emailed")} format="count" />
        <Stat label="Reply rate, people" measure={statOf(replyRate, "unique_reply_rate")} format="percent" directionality="up_is_good" />
        <Stat label="Positive share of replies" measure={statOf(positive, "positive_reply_rate")} format="percent" directionality="up_is_good" />
        <Stat label="Opt-out rate" measure={statOf(optOut, "opt_out_rate")} format="percent" directionality="down_is_good" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Widget question="Is the motion trending the right way?" drillHref="/outreach">
          {weekly.ok ? (
            <LineChart
              title="Weekly sends and reply rate"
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
        <Widget question="How do replies split by sentiment? (90d, per person)" drillHref="/outreach?status=replied" drillLabel="See replies">
          <Donut slices={sentimentSlices} emptyText="No classified replies yet." />
        </Widget>
        <Widget question="Which sequence step earns the reply? (90d)">
          {bySteps.ok ? (
            <BarList
              rows={barsOf(bySteps, "sequence_step", "reply_rate").map((r) => ({ ...r, label: `Step ${r.label}` }))}
              format="percent"
            />
          ) : (
            <WidgetError error={bySteps.error} />
          )}
        </Widget>
        <Widget question="Which templates are working? (90d)">
          {byTemplate.ok ? (
            <BarList rows={barsOf(byTemplate, "template", "reply_rate")} format="percent" emptyText="No template sends yet." />
          ) : (
            <WidgetError error={byTemplate.error} />
          )}
        </Widget>
      </div>

      <section className="mt-6 rounded-xl border border-dashed border-edge bg-surface/50 p-4">
        <h2 className="text-sm font-medium text-muted">Passive diagnostics — not outcomes</h2>
        <p className="mb-3 text-xs text-muted/70">
          Pixel opens are blocked by many mail clients and inflated by prefetchers. They never feed
          scores, alerts, or priorities here — shown only as a delivery sanity check.
        </p>
        <div className="max-w-xs">
          <Stat label="Open rate (30d)" measure={statOf(openRate, "open_rate")} format="percent" passive />
        </div>
      </section>

      <Definitions
        items={definitionsFor([
          "emails_sent",
          "unique_contacts_emailed",
          "unique_reply_rate",
          "reply_rate",
          "positive_reply_rate",
          "opt_out_rate",
          "open_rate",
        ])}
      />
    </div>
  );
}
