import { redirect } from "next/navigation";
import { isNull, or, eq } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { emailTemplates } from "@/db/schema";
import { SettingsNav } from "../_components/SettingsNav";
import { TemplateEditor } from "../../_components/TemplateEditor";

export const dynamic = "force-dynamic";

export default async function TemplatesPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");

  const rows = await db
    .select()
    .from(emailTemplates)
    .where(or(eq(emailTemplates.tenantId, auth.tenant.id), isNull(emailTemplates.tenantId)));

  const templates = rows.map((t) => ({
    id: t.id,
    key: t.key,
    subjectTemplate: t.subjectTemplate,
    bodyTemplate: t.bodyTemplate,
    scope: (t.tenantId ? "tenant" : "stock") as "tenant" | "stock",
  }));

  return (
    <div className="max-w-5xl">
      <SettingsNav active="/settings/templates" />
      <h1 className="mb-1 text-2xl font-semibold">Greetings &amp; templates</h1>
      <p className="mb-6 text-sm text-muted">
        Every outreach email is built from these. Edit a stock template and
        save — your version wins. Slots like {"{{school_name}}"} are filled
        from real research data at draft time.
      </p>
      <TemplateEditor templates={templates} />
    </div>
  );
}
