import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { integrations } from "@/db/schema";
import { SettingsNav } from "../_components/SettingsNav";
import { IntegrationsForm } from "../../_components/IntegrationsForm";

export const dynamic = "force-dynamic";

// Disabled for the customer demo — the nav link is removed (see
// SettingsNav.tsx) but the route itself must also refuse to render the
// Paperclip Agents form for anyone hitting the URL directly. Restore by
// flipping this back to false. (Typed as `boolean`, not `true`, so the
// unreachable-when-disabled code below still gets full type-checking.)
const DEMO_DISABLE_INTEGRATIONS: boolean = true;

export default async function IntegrationsPage() {
  if (DEMO_DISABLE_INTEGRATIONS) redirect("/settings/branding");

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
