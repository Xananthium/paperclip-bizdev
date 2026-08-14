import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { reportDefinitions, reportVersions } from "@/db/schema";
import { insightsEnabled } from "@/entitlements";
import { AsOf, InsightsNav } from "../_components/InsightsShell";
import { ReportActions } from "./_components/ReportActions";

export const dynamic = "force-dynamic";

export default async function ReportLibraryPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  if (!insightsEnabled(auth.tenant.settings)) notFound();

  const reports = await db
    .select()
    .from(reportDefinitions)
    .where(and(eq(reportDefinitions.tenantId, auth.tenant.id), isNull(reportDefinitions.archivedAt)))
    .orderBy(desc(reportDefinitions.updatedAt));

  const versionIds = reports.map((r) => r.currentVersionId).filter((v): v is string => Boolean(v));
  const versions = versionIds.length
    ? await db.select().from(reportVersions).where(inArray(reportVersions.id, versionIds))
    : [];
  const versionById = new Map(versions.map((v) => [v.id, v]));

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Reports</h1>
        <AsOf timezone={auth.tenant.settings.timezone} />
      </div>
      <InsightsNav active="/insights/reports" />

      <div className="mb-4 flex justify-between">
        <p className="text-sm text-muted">
          Saved report definitions — every edit is a new immutable version.
        </p>
        <Link
          href="/insights/explore"
          className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-white"
        >
          + New report
        </Link>
      </div>

      <div className="overflow-hidden rounded-xl border border-edge bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-raised/40 text-left text-muted">
              <tr>
                <th className="px-3 py-2">Report</th>
                <th className="px-3 py-2">Source</th>
                <th className="px-3 py-2">Metrics</th>
                <th className="px-3 py-2">v</th>
                <th className="px-3 py-2">Updated</th>
                <th className="px-3 py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {reports.map((r) => {
                const v = r.currentVersionId ? versionById.get(r.currentVersionId) : undefined;
                return (
                  <tr key={r.id} className="border-t border-edge/50">
                    <td className="px-3 py-2">
                      <Link href={`/insights/reports/${r.id}`} className="font-medium text-ink underline-offset-2 hover:underline">
                        {r.name}
                      </Link>
                      {r.description && <div className="text-xs text-muted">{r.description}</div>}
                    </td>
                    <td className="px-3 py-2 text-muted">{v?.spec.data_source ?? "—"}</td>
                    <td className="px-3 py-2 text-xs text-muted">
                      {v?.spec.measures.map((m) => m.metric).join(", ") ?? "—"}
                    </td>
                    <td className="px-3 py-2 tabular-nums">{v?.version ?? "—"}</td>
                    <td className="px-3 py-2 text-muted">{r.updatedAt.toLocaleDateString()}</td>
                    <td className="px-3 py-2">
                      {v && (
                        <span className="flex items-center gap-1">
                          <Link
                            href={`/insights/explore?report=${r.id}`}
                            className="rounded-md border border-edge px-2 py-1 text-xs text-muted hover:bg-raised"
                          >
                            Edit
                          </Link>
                          <ReportActions reportId={r.id} spec={v.spec} name={r.name} isOwner={auth.role === "owner"} />
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {reports.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-muted/70">
                    No saved reports yet — build one in Explore.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
