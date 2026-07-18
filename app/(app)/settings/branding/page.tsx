import { redirect } from "next/navigation";
import Link from "next/link";
import { getAuth } from "@/auth/session";
import { BrandingForm } from "../../_components/BrandingForm";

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
      <div className="mb-6 flex gap-4 text-sm">
        <span className="font-medium text-indigo-600">Branding</span>
        <Link href="/settings/email" className="text-zinc-500 hover:underline">
          Email connections
        </Link>
      </div>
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
