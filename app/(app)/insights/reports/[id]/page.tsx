import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { reportDefinitions, reportVersions } from "@/db/schema";
import { insightsEnabled } from "@/entitlements";
import { runReport } from "@/insights/run";
import type { RunEnvelope } from "@/insights/types";
import { AsOf, InsightsNav } from "../../_components/InsightsShell";
import { EnvelopeTable, EnvelopeWarnings } from "../../_components/EnvelopeTable";

export const dynamic = "force-dynamic";

export default async function ReportDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ version?: string }>;
}) {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  if (!insightsEnabled(auth.tenant.settings)) notFound();
  const { id } = await params;
  const { version: versionParam } = await searchParams;

  const [report] = await db
    .select()
    .from(reportDefinitions)
    .where(and(eq(reportDefinitions.id, id), eq(reportDefinitions.tenantId, auth.tenant.id)));
  if (!report) notFound();

  const versions = await db
    .select()
    .from(reportVersions)
    .where(eq(reportVersions.reportId, report.id))
    .orderBy(desc(reportVersions.version));
  const version = versionParam
    ? versions.find((v) => v.version === Number(versionParam))
    : versions.find((v) => v.id === report.currentVersionId) ?? versions[0];
  if (!version) notFound();

  let envelope: RunEnvelope | null = null;
  let runError: string | null = null;
  try {
    envelope = await runReport(version.spec, {
      tenantId: auth.tenant.id,
      tenantTimezone: auth.tenant.settings.timezone,
      minLeadScoreToDraft: auth.tenant.settings.minLeadScoreToDraft,
      timeoutMs: 10_000,
    });
  } catch (err) {
    const validation = (err as { validation?: { errors: string[] } }).validation;
    runError = validation ? validation.errors.join("; ") : "This report couldn't run.";
  }

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">{report.name}</h1>
        <AsOf timezone={auth.tenant.settings.timezone} />
      </div>
      <InsightsNav active="/insights/reports" />

      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <Link
          href={`/insights/explore?report=${report.id}`}
          className="rounded-md border border-edge px-3 py-1.5 text-sm hover:bg-raised"
        >
          Edit (new version)
        </Link>
        <span className="text-muted">
          Version {version.version} of {versions[0]?.version ?? version.version}
          {versions.length > 1 && (
            <>
              {" · "}
              {versions.map((v) => (
                <Link
                  key={v.id}
                  href={`/insights/reports/${report.id}?version=${v.version}`}
                  className={v.id === version.id ? "font-medium text-ink" : "underline"}
                >
                  v{v.version}{" "}
                </Link>
              ))}
            </>
          )}
        </span>
      </div>

      {envelope ? (
        <>
          <EnvelopeTable envelope={envelope} />
          <EnvelopeWarnings envelope={envelope} />
          <p className="mt-2 text-xs text-muted/70">
            {envelope.range ? `${envelope.range.start} → ${envelope.range.end} · ` : ""}
            {envelope.timezone} · source: {envelope.source} · metric versions:{" "}
            {Object.entries(envelope.metric_versions)
              .map(([k, v]) => `${k}@v${v}`)
              .join(", ")}
          </p>
        </>
      ) : (
        <p className="rounded-lg border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-danger">
          {runError}
        </p>
      )}
    </div>
  );
}
