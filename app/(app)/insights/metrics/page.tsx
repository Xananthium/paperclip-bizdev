import { notFound, redirect } from "next/navigation";
import { getAuth } from "@/auth/session";
import { insightsEnabled } from "@/entitlements";
import { METRICS } from "@/insights/metrics/catalog";
import { DATA_SOURCES } from "@/insights/registry";
import { AsOf, InsightsNav } from "../_components/InsightsShell";

export const dynamic = "force-dynamic";

/** Metric governance: every number the system can show, its exact
 * definition, version, grain, time basis, and certification — one
 * definition per metric, visible in the product. */
export default async function MetricsGovernancePage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  if (!insightsEnabled(auth.tenant.settings)) notFound();

  const metrics = Object.values(METRICS).sort((a, b) =>
    a.source === b.source ? a.key.localeCompare(b.key) : a.source.localeCompare(b.source),
  );

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Metric catalog</h1>
        <AsOf timezone={auth.tenant.settings.timezone} />
      </div>
      <InsightsNav active="/insights/metrics" />
      <p className="mb-4 max-w-2xl text-sm text-muted">
        One definition per metric — the same key, grain, numerator, denominator, and time basis is
        used everywhere it appears (dashboards, reports, exports, alerts). Definition changes bump
        the version; saved reports record the versions they ran with.
      </p>
      <div className="overflow-x-auto rounded-xl border border-edge bg-surface">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-raised/40 text-left text-muted">
            <tr>
              <th className="px-3 py-2">Metric</th>
              <th className="px-3 py-2">Data source</th>
              <th className="px-3 py-2">Grain</th>
              <th className="px-3 py-2">Time basis</th>
              <th className="px-3 py-2">v</th>
              <th className="px-3 py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {metrics.map((m) => (
              <tr key={m.key} className="border-t border-edge/50 align-top">
                <td className="px-3 py-2">
                  <div className="font-medium text-ink">{m.label}</div>
                  <div className="max-w-md text-xs text-muted">{m.description}</div>
                  <code className="text-[10px] text-muted/60">{m.key}</code>
                </td>
                <td className="px-3 py-2">{DATA_SOURCES[m.source]?.label ?? m.source}</td>
                <td className="px-3 py-2">{m.grain}</td>
                <td className="px-3 py-2">{m.timeBasis}</td>
                <td className="px-3 py-2 tabular-nums">{m.version}</td>
                <td className="px-3 py-2">
                  <span className="flex flex-wrap gap-1">
                    {m.certified && (
                      <span className="rounded bg-teal/15 px-1.5 py-0.5 text-[10px] font-medium text-teal">
                        certified
                      </span>
                    )}
                    {m.passive && (
                      <span className="rounded bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning">
                        passive
                      </span>
                    )}
                    {!m.alertable && !m.passive && (
                      <span className="rounded bg-raised px-1.5 py-0.5 text-[10px] text-muted">no alerts</span>
                    )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
