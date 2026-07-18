import { redirect } from "next/navigation";
import { getAuth } from "@/auth/session";
import { BrandingForm } from "../../_components/BrandingForm";
import { SettingsNav } from "../_components/SettingsNav";

export const dynamic = "force-dynamic";

export default async function BrandingSettingsPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");

  const branding = auth.tenant.branding as {
    productName?: string;
    primaryColor?: string;
    postalAddress?: string;
  };

  return (
    <div>
      <SettingsNav active="/settings/branding" />
      <h1 className="mb-6 text-2xl font-semibold">Branding &amp; limits</h1>
      <BrandingForm
        initial={{
          productName: branding.productName ?? "Paperclip",
          primaryColor: branding.primaryColor ?? "#4f46e5",
          postalAddress: branding.postalAddress ?? "",
          dailySendCap: auth.tenant.settings.dailySendCap ?? 25,
          draftScoreThreshold: auth.tenant.settings.draftScoreThreshold ?? 30,
        }}
      />
    </div>
  );
}
