import { notFound, redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { reportDefinitions, reportVersions } from "@/db/schema";
import { insightsEnabled } from "@/entitlements";
import { AsOf, InsightsNav } from "../_components/InsightsShell";
import { ExploreBuilder } from "./_components/ExploreBuilder";

export const dynamic = "force-dynamic";

export default async function ExplorePage({
  searchParams,
}: {
  searchParams: Promise<{ report?: string }>;
}) {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  if (!insightsEnabled(auth.tenant.settings)) notFound();
  const params = await searchParams;

  let editReportId: string | undefined;
  let initialSpec: Record<string, unknown> | undefined;
  let initialName: string | undefined;
  if (params.report) {
    const [report] = await db
      .select()
      .from(reportDefinitions)
      .where(and(eq(reportDefinitions.id, params.report), eq(reportDefinitions.tenantId, auth.tenant.id)));
    if (report?.currentVersionId) {
      const [version] = await db
        .select()
        .from(reportVersions)
        .where(eq(reportVersions.id, report.currentVersionId));
      if (version) {
        editReportId = report.id;
        initialSpec = version.spec as unknown as Record<string, unknown>;
        initialName = report.name;
      }
    }
  }

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">
          {editReportId ? `Edit: ${initialName}` : "Explore — build a report"}
        </h1>
        <AsOf timezone={auth.tenant.settings.timezone} />
      </div>
      <InsightsNav active="/insights/explore" />
      <ExploreBuilder editReportId={editReportId} initialSpec={initialSpec} initialName={initialName} />
    </div>
  );
}
