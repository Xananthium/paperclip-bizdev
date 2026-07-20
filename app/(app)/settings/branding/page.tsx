import { redirect } from "next/navigation";
import { getAuth } from "@/auth/session";
import { DEFAULT_PRODUCT_NAME } from "@/branding";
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
          productName: branding.productName ?? DEFAULT_PRODUCT_NAME,
          primaryColor: auth.tenant.branding.theme?.primary ?? "#8b5cf6",
          accentTeal: auth.tenant.branding.theme?.teal ?? "#2dd4bf",
          accentAmber: auth.tenant.branding.theme?.amber ?? "#fbbf24",
          accentMagenta: auth.tenant.branding.theme?.magenta ?? "#f472b6",
          postalAddress: branding.postalAddress ?? "",
          dailySendCap: auth.tenant.settings.dailySendCap ?? 25,
          draftScoreThreshold: auth.tenant.settings.draftScoreThreshold ?? 30,
        }}
      />
    </div>
  );
}
