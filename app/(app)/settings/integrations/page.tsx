import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { integrations } from "@/db/schema";
import { SettingsNav } from "../_components/SettingsNav";
import { IntegrationsForm } from "../../_components/IntegrationsForm";

export const dynamic = "force-dynamic";

export default async function IntegrationsPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");

  const [existing] = await db
    .select({ status: integrations.status })
    .from(integrations)
    .where(
      and(
        eq(integrations.tenantId, auth.tenant.id),
        eq(integrations.kind, "paperclip_agents"),
      ),
    );

  return (
    <div>
      <SettingsNav active="/settings/integrations" />
      <h1 className="mb-6 text-2xl font-semibold">Integrations</h1>
      <IntegrationsForm configured={existing?.status === "active"} />
    </div>
  );
}
