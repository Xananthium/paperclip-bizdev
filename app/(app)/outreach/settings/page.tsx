import { redirect } from "next/navigation";
import { getAuth } from "@/auth/session";
import { normalizeThreshold } from "@/scoring/threshold";
import { buyerIntentEnabled, insightsEnabled, isBetaTenant } from "@/entitlements";
import { OutreachNav } from "../_components/OutreachNav";
import { MinLeadScoreForm } from "../../_components/MinLeadScoreForm";
import { FeatureToggles } from "../../_components/FeatureToggles";

export const dynamic = "force-dynamic";

export default async function OutreachSettingsPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");

  return (
    <div>
      <OutreachNav active="/outreach/settings" />
      <h1 className="mb-2 text-2xl font-semibold">Outreach settings</h1>
      <p className="mb-6 max-w-2xl text-sm text-muted">
        The quality gate on the pipeline. Everything below the bar stops after scoring — it stays a
        lead you can work by hand, it just never drafts an email or lands in Approvals. Skipped
        leads are logged to the Activity feed, so a quiet board is always explainable.
      </p>

      <FeatureToggles
        buyerIntent={buyerIntentEnabled(auth.tenant.settings)}
        insights={insightsEnabled(auth.tenant.settings)}
        canEdit={auth.role === "owner"}
        isBeta={isBetaTenant(auth.tenant.settings)}
      />

      <MinLeadScoreForm
        initialThreshold={normalizeThreshold(auth.tenant.settings.minLeadScoreToDraft)}
        canEdit={auth.role === "owner"}
      />
    </div>
  );
}
