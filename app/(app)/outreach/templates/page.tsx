import { redirect } from "next/navigation";
import { asc, isNull, or, eq } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { getAccountVocab } from "@/packs/vocab";
import { db } from "@/db/client";
import { emailTemplates } from "@/db/schema";
import { OutreachNav } from "../_components/OutreachNav";
import { TemplateEditor } from "../../_components/TemplateEditor";

export const dynamic = "force-dynamic";

export default async function TemplatesPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const vocab = await getAccountVocab();

  const rows = await db
    .select()
    .from(emailTemplates)
    .where(or(eq(emailTemplates.tenantId, auth.tenant.id), isNull(emailTemplates.tenantId)))
    .orderBy(asc(emailTemplates.key), asc(emailTemplates.variant));

  const templates = rows.map((t) => ({
    id: t.id,
    key: t.key,
    variant: t.variant,
    subjectTemplate: t.subjectTemplate,
    bodyTemplate: t.bodyTemplate,
    scope: (t.tenantId ? "tenant" : "stock") as "tenant" | "stock",
  }));

  const tenantOwned = new Set(rows.filter((t) => t.tenantId).map((t) => t.key));

  return (
    <div className="max-w-5xl">
      <OutreachNav active="/outreach/templates" />
      <h1 className="mb-1 text-2xl font-semibold">Templates</h1>
      <p className="mb-4 max-w-3xl text-sm text-muted">
        Every outreach email is built from these. Account slots are filled from
        real {vocab.nounLower} research data at draft time — nothing is written by a language model,
        which is why a draft can never invent a fact about an account.
      </p>
      <p className="mb-6 max-w-3xl rounded-lg border border-edge/60 bg-raised/40 px-4 py-3 text-sm text-muted">
        Each template has several <span className="text-ink/85">variants</span> — different ways of
        making the same pitch. One is chosen per lead and stays fixed for that lead, so a hundred
        sends are not a hundred copies of one email. Editing any variant of a template means your
        versions are the only ones used for it.
        {tenantOwned.size > 0 && (
          <> Currently customised: {[...tenantOwned].join(", ")}.</>
        )}
      </p>
      <TemplateEditor templates={templates} />
    </div>
  );
}
