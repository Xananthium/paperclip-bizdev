import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, desc, eq, isNull } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { dashboards, dashboardVersions, reportDefinitions, reportVersions } from "@/db/schema";
import { insightsEnabled } from "@/entitlements";
import { runReport } from "@/insights/run";
import type { RunEnvelope } from "@/insights/types";
import { AsOf, InsightsNav, Widget, WidgetError } from "../../_components/InsightsShell";
import { EnvelopeTable, EnvelopeWarnings } from "../../_components/EnvelopeTable";
import { BarList } from "../../../_components/charts/BarList";
import { LineChart } from "../../../_components/charts/LineChart";
import { Donut } from "../../../_components/charts/Donut";
import { Funnel } from "../../../_components/charts/Funnel";
import { Stat } from "../../../_components/charts/Stat";
import { LayoutEditor, type EditorWidget } from "./_components/LayoutEditor";

export const dynamic = "force-dynamic";

function WidgetViz({ viz, envelope }: { viz: string; envelope: RunEnvelope }) {
  const dimKey = envelope.columns.find((c) => c.kind === "dimension")?.key;
  const measure = envelope.columns.find((c) => c.kind === "measure");
  if (viz === "table" || !measure) return <EnvelopeTable envelope={envelope} />;

  if (viz === "stat" || !dimKey) {
    const row = envelope.rows[0];
    return (
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {envelope.columns
          .filter((c) => c.kind === "measure")
          .map((c) => (
            <Stat key={c.key} label={c.label} measure={row?.measures[c.key] ?? { value: null }} format={c.format} />
          ))}
      </div>
    );
  }

  const rows = envelope.rows.map((r) => ({
    label: r.dims[dimKey] ?? "(none)",
    value: r.measures[measure.key]?.value ?? null,
  }));
  if (viz === "bar") return <BarList rows={rows} format={measure.format} />;
  if (viz === "donut") return <Donut slices={rows.map((r) => ({ label: r.label, count: r.value ?? 0 }))} />;
  if (viz === "funnel") return <Funnel stages={rows.map((r) => ({ label: r.label, count: r.value ?? 0 }))} />;
  if (viz === "line") {
    return (
      <LineChart
        title={measure.label}
        labels={rows.map((r) => r.label)}
        series={[{ label: measure.label, values: rows.map((r) => r.value), format: measure.format }]}
      />
    );
  }
  return <EnvelopeTable envelope={envelope} />;
}

export default async function DashboardDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ edit?: string; version?: string }>;
}) {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  if (!insightsEnabled(auth.tenant.settings)) notFound();
  const { id } = await params;
  const { edit, version: versionParam } = await searchParams;

  const [dashboard] = await db
    .select()
    .from(dashboards)
    .where(and(eq(dashboards.id, id), eq(dashboards.tenantId, auth.tenant.id)));
  if (!dashboard) notFound();

  const versions = await db
    .select()
    .from(dashboardVersions)
    .where(eq(dashboardVersions.dashboardId, dashboard.id))
    .orderBy(desc(dashboardVersions.version));
  const version = versionParam
    ? versions.find((v) => v.version === Number(versionParam))
    : versions.find((v) => v.id === dashboard.currentVersionId) ?? versions[0];

  const tenantReports = await db
    .select({ id: reportDefinitions.id, name: reportDefinitions.name, currentVersionId: reportDefinitions.currentVersionId })
    .from(reportDefinitions)
    .where(and(eq(reportDefinitions.tenantId, auth.tenant.id), isNull(reportDefinitions.archivedAt)));

  const widgets = version?.layout.widgets ?? [];
  const widgetResults = await Promise.all(
    widgets.map(async (w) => {
      const report = tenantReports.find((r) => r.id === w.reportId);
      if (!report) return { w, name: "(archived report)", envelope: null, error: "This widget's report was archived — repoint or remove it." };
      const versionId = w.reportVersionId ?? report.currentVersionId;
      const [rv] = versionId
        ? await db.select().from(reportVersions).where(eq(reportVersions.id, versionId))
        : [];
      if (!rv) return { w, name: report.name, envelope: null, error: "Report version missing." };
      try {
        const envelope = await runReport(rv.spec, {
          tenantId: auth.tenant.id,
          tenantTimezone: auth.tenant.settings.timezone,
          minLeadScoreToDraft: auth.tenant.settings.minLeadScoreToDraft,
          timeoutMs: 10_000,
        });
        return { w, name: w.title ?? report.name, envelope, error: null };
      } catch {
        return { w, name: report.name, envelope: null, error: "This widget couldn't load." };
      }
    }),
  );

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">{dashboard.name}</h1>
        <AsOf timezone={auth.tenant.settings.timezone} />
      </div>
      <InsightsNav active="/insights/dashboards" />

      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <Link
          href={`/insights/dashboards/${dashboard.id}${edit ? "" : "?edit=1"}`}
          className="rounded-md border border-edge px-3 py-1.5 hover:bg-raised"
        >
          {edit ? "View" : "Edit layout"}
        </Link>
        {version && versions.length > 0 && (
          <span className="text-muted">
            Version {version.version}
            {versions.length > 1 && (
              <>
                {" · "}
                {versions.slice(0, 8).map((v) => (
                  <Link
                    key={v.id}
                    href={`/insights/dashboards/${dashboard.id}?version=${v.version}`}
                    className={v.id === version.id ? "font-medium text-ink" : "underline"}
                  >
                    v{v.version}{" "}
                  </Link>
                ))}
              </>
            )}
          </span>
        )}
      </div>

      {edit ? (
        <LayoutEditor
          dashboardId={dashboard.id}
          initialWidgets={widgets as EditorWidget[]}
          reports={tenantReports.map((r) => ({ id: r.id, name: r.name }))}
        />
      ) : widgetResults.length === 0 ? (
        <p className="rounded-xl border border-dashed border-edge p-10 text-center text-sm text-muted/70">
          Empty dashboard — Edit layout to add saved reports.
        </p>
      ) : (
        <div className="grid grid-cols-12 gap-4">
          {widgetResults.map(({ w, name, envelope, error }) => (
            <div key={w.id} className={w.w <= 6 ? "col-span-12 lg:col-span-6" : "col-span-12"}>
              <Widget question={name} drillHref={`/insights/reports/${w.reportId}`} drillLabel="Open report">
                {envelope ? (
                  <>
                    <WidgetViz viz={w.viz} envelope={envelope} />
                    <EnvelopeWarnings envelope={envelope} />
                  </>
                ) : (
                  <WidgetError error={error ?? "Unavailable"} />
                )}
              </Widget>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
