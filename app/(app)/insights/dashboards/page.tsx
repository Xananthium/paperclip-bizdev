import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, desc, eq, isNull } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { dashboards } from "@/db/schema";
import { insightsEnabled } from "@/entitlements";
import { AsOf, InsightsNav } from "../_components/InsightsShell";
import { NewDashboardForm } from "./_components/DashboardManager";

export const dynamic = "force-dynamic";

export default async function DashboardsPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  if (!insightsEnabled(auth.tenant.settings)) notFound();

  const rows = await db
    .select()
    .from(dashboards)
    .where(and(eq(dashboards.tenantId, auth.tenant.id), isNull(dashboards.archivedAt)))
    .orderBy(desc(dashboards.updatedAt));

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Dashboards</h1>
        <AsOf timezone={auth.tenant.settings.timezone} />
      </div>
      <InsightsNav active="/insights/dashboards" />

      <div className="mb-4 flex items-end justify-between gap-4">
        <p className="text-sm text-muted">
          Arrangements of saved reports. Publishing a layout creates an immutable version.
        </p>
        <NewDashboardForm />
      </div>

      <ul className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {rows.map((d) => (
          <li key={d.id} className="rounded-xl border border-edge bg-surface p-4">
            <Link href={`/insights/dashboards/${d.id}`} className="font-medium text-ink underline-offset-2 hover:underline">
              {d.name}
            </Link>
            {d.description && <p className="text-xs text-muted">{d.description}</p>}
            <p className="mt-2 text-xs text-muted/70">updated {d.updatedAt.toLocaleDateString()}</p>
          </li>
        ))}
        {rows.length === 0 && (
          <li className="rounded-xl border border-dashed border-edge p-8 text-center text-sm text-muted/70 md:col-span-2 lg:col-span-3">
            No dashboards yet — create one and add saved reports to it.
          </li>
        )}
      </ul>
    </div>
  );
}
