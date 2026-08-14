import { notFound, redirect } from "next/navigation";
import { getAuth } from "@/auth/session";
import { insightsEnabled } from "@/entitlements";
import { AsOf, InsightsNav } from "../_components/InsightsShell";
import { ScheduledManager } from "./_components/ScheduledManager";

export const dynamic = "force-dynamic";

export default async function ScheduledPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  if (!insightsEnabled(auth.tenant.settings)) notFound();

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Scheduled &amp; alerts</h1>
        <AsOf timezone={auth.tenant.settings.timezone} />
      </div>
      <InsightsNav active="/insights/scheduled" />
      <ScheduledManager isOwner={auth.role === "owner"} />
    </div>
  );
}
