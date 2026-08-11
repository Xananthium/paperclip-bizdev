import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { getAccountVocab } from "@/packs/vocab";
import { db } from "@/db/client";
import { integrations } from "@/db/schema";
import { DEFAULT_PRODUCT_NAME } from "@/branding";
import { SettingsNav } from "../_components/SettingsNav";
import { AiKeyForm } from "../../_components/AiKeyForm";

export const dynamic = "force-dynamic";

export default async function AiSettingsPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const vocab = await getAccountVocab();

  // Status only. The key itself is AES-GCM encrypted in `integrations` and
  // is never decrypted here — nothing on this page needs it, so nothing on
  // this page reads it.
  const [existing] = await db
    .select({ status: integrations.status, lastError: integrations.lastError })
    .from(integrations)
    .where(and(eq(integrations.tenantId, auth.tenant.id), eq(integrations.kind, "ai_provider")));

  const settings = auth.tenant.settings;
  const productName = auth.tenant.branding.productName ?? DEFAULT_PRODUCT_NAME;

  return (
    <div>
      <SettingsNav active="/settings/ai" />
      <h1 className="mb-1 text-2xl font-semibold">AI (optional)</h1>

      {/* Product stance, stated first and stated plainly. A customer who
          believes a key is required will either not use the product or will
          hand money to a third party for no reason. Neither is acceptable,
          so this is a headline, not a footnote. */}
      <div className="mb-6 max-w-2xl rounded-xl border border-teal/50 bg-teal/10 p-4">
        <p className="text-sm font-semibold text-teal">Discovery works without this.</p>
        <p className="mt-1 text-sm text-muted">
          {productName} finds {vocab.nounLower}s, crawls them, scores leads and drafts
          outreach with no API key and no GPU. Everything on this page is
          extra capability you can switch on if you want it — never a
          requirement, and never a degraded experience if you skip it.
        </p>
        <p className="mt-2 text-xs text-muted">
          Honest status: a key saved here unlocks REACH drafting — an LLM
          writes each outreach draft from the lead&apos;s real evidence, a
          style lint and an automated judge gate it, and it still lands in
          Approvals for your sign-off. It is off by default, pilot-capped,
          and every failure falls back to the deterministic template draft.
          Works with any OpenAI-compatible endpoint (provider &quot;custom&quot; +
          base URL — e.g. Groq&apos;s free tier at
          https://api.groq.com/openai/v1) or an OpenAI/Anthropic key. Calls
          are metered per day; the meter enforces your budget before each
          request.
        </p>
      </div>

      <AiKeyForm
        productName={productName}
        configured={existing?.status === "active"}
        status={existing?.status ?? null}
        lastError={existing?.lastError ?? null}
        initial={{
          provider: settings.aiProvider ?? "openai",
          baseUrl: settings.aiBaseUrl ?? "",
          model: settings.aiModel ?? "",
          spendCapUsd: settings.aiSpendCapUsd ?? 20,
        }}
        canEdit={auth.role === "owner"}
        accountNoun={vocab.noun}
      />
    </div>
  );
}
