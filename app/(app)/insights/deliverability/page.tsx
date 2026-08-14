import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { emailConnections } from "@/db/schema";
import { insightsEnabled } from "@/entitlements";
import { AsOf, Definitions, InsightsNav, Widget, WidgetError } from "../_components/InsightsShell";
import { Stat } from "../../_components/charts/Stat";
import { Donut } from "../../_components/charts/Donut";
import { LineChart } from "../../_components/charts/LineChart";
import { definitionsFor, runSpec, seriesOf, statOf } from "../_lib";

export const dynamic = "force-dynamic";

export default async function DeliverabilityInsightsPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  if (!insightsEnabled(auth.tenant.settings)) notFound();

  const range30 = { mode: "relative" as const, relative_period: "last_30d" as const };
  const [bounce, optOut, suppressions, byReason, weekly, connections] = await Promise.all([
    runSpec(auth, { data_source: "email_events", measures: [{ metric: "bounce_rate" }], time_range: range30 }),
    runSpec(auth, { data_source: "emails", measures: [{ metric: "opt_out_rate" }], time_range: range30 }),
    runSpec(auth, { data_source: "suppressions", measures: [{ metric: "suppression_adds" }], time_range: range30, comparison: "previous_period" }),
    runSpec(auth, {
      data_source: "suppressions",
      measures: [{ metric: "suppression_adds", alias: "count" }],
      dimensions: [{ field: "reason" }],
      time_range: { mode: "relative", relative_period: "last_90d" },
    }),
    runSpec(auth, {
      data_source: "email_events",
      measures: [{ metric: "bounce_rate" }],
      dimensions: [{ field: "occurred_at", date_grain: "week" }],
      time_range: { mode: "relative", relative_period: "last_90d" },
    }),
    db.select().from(emailConnections).where(eq(emailConnections.tenantId, auth.tenant.id)),
  ]);

  const weeklyData = seriesOf(weekly, "occurred_at", ["bounce_rate"]);
  const reasonSlices = byReason.ok
    ? byReason.envelope.rows.map((r) => ({ label: r.dims.reason ?? "unknown", count: r.measures.count?.value ?? 0 }))
    : [];

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Deliverability &amp; channel health</h1>
        <AsOf timezone={auth.tenant.settings.timezone} />
      </div>
      <InsightsNav active="/insights/deliverability" />

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3">
        <Stat label="Bounce rate (30d)" measure={statOf(bounce, "bounce_rate")} format="percent" directionality="down_is_good" hint="trust guardrail" />
        <Stat label="Opt-out rate (30d)" measure={statOf(optOut, "opt_out_rate")} format="percent" directionality="down_is_good" />
        <Stat label="Do-not-contact adds (30d)" measure={statOf(suppressions, "suppression_adds")} format="count" directionality="down_is_good" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Widget question="Is bounce rate trending up? (weekly)">
          {weekly.ok ? (
            <LineChart
              title="Weekly bounce rate"
              labels={weeklyData.labels}
              series={[{ label: "Bounce rate", values: weeklyData.series[0].values, format: "percent" }]}
              emptyText="No send events in the last 90 days."
            />
          ) : (
            <WidgetError error={weekly.error} />
          )}
        </Widget>
        <Widget question="Why are addresses being suppressed? (90d)">
          <Donut slices={reasonSlices} emptyText="No suppressions in the last 90 days." />
        </Widget>
      </div>

      <Widget question="Are the sending mailboxes healthy?" drillHref="/settings/email" drillLabel="Email settings" className="mt-4">
        {connections.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted/70">
            No mailbox connected yet — connect one under Settings → Email.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-sm">
              <thead className="text-left text-muted">
                <tr>
                  <th className="py-1 pr-3">From</th>
                  <th className="py-1 pr-3">Provider</th>
                  <th className="py-1 pr-3">Status</th>
                  <th className="py-1 pr-3">Last reply poll</th>
                </tr>
              </thead>
              <tbody>
                {connections.map((c) => (
                  <tr key={c.id} className="border-t border-edge/40">
                    <td className="py-1.5 pr-3">{c.fromEmail}</td>
                    <td className="py-1.5 pr-3">{c.provider}</td>
                    <td className={`py-1.5 pr-3 ${c.status === "active" ? "text-teal" : "text-danger"}`}>
                      {c.status}
                      {c.lastError ? ` — ${c.lastError.slice(0, 40)}` : ""}
                    </td>
                    <td className="py-1.5 pr-3 text-muted">
                      {c.lastPolledAt ? c.lastPolledAt.toLocaleString() : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Widget>

      <Definitions items={definitionsFor(["bounce_rate", "opt_out_rate", "suppression_adds"])} />
    </div>
  );
}
