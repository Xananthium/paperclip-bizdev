import { redirect } from "next/navigation";
import { getAuth } from "@/auth/session";
import { getAccountVocab } from "@/packs/vocab";
import { SettingsNav } from "../_components/SettingsNav";
import { CommissionRateForm } from "../../_components/CommissionRateForm";
import { TerritoryForm } from "../../_components/TerritoryForm";

export const dynamic = "force-dynamic";

export default async function CommissionSettingsPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const vocab = await getAccountVocab();

  return (
    <div>
      <SettingsNav active="/settings/commission" />
      <h1 className="mb-6 text-2xl font-semibold">Commission</h1>

      <CommissionRateForm
        initialRateBps={auth.tenant.settings.commissionRateBps ?? 2000}
        canEdit={auth.role === "owner"}
      />

      <TerritoryForm
        initialTerritoryStates={auth.tenant.settings.territoryStates}
        canEdit={auth.role === "owner"}
        accountNoun={vocab.nounLower}
      />
    </div>
  );
}
