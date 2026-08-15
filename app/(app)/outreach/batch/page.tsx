import { redirect } from "next/navigation";
import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { getAccountVocab } from "@/packs/vocab";
import { db } from "@/db/client";
import { emailTemplates, emailConnections } from "@/db/schema";
import { isGenericLocalpart } from "@/crawler/contacts";
import { OutreachNav } from "../_components/OutreachNav";
import { BatchComposer, type BatchCandidate } from "../_components/BatchComposer";

export const dynamic = "force-dynamic";

export default async function BatchPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const vocab = await getAccountVocab();

  const templateRows = await db
    .select()
    .from(emailTemplates)
    .where(or(eq(emailTemplates.tenantId, auth.tenant.id), isNull(emailTemplates.tenantId)))
    .orderBy(asc(emailTemplates.key), asc(emailTemplates.variant));
  // A tenant that has written its own templates uses only those, matching
  // what the pipeline does at draft time.
  const own = templateRows.filter((t) => t.tenantId);
  const templates = (own.length > 0 ? own : templateRows).map((t) => ({
    id: t.id,
    key: t.key,
    variant: t.variant,
    subjectTemplate: t.subjectTemplate,
  }));

  /** ONE contact per school, chosen in SQL rather than by fetching a page
   * of rows and thinning it afterwards.
   *
   * The first version did exactly that — limit 400, then dedupe in JS — and
   * showed 10 prospects out of 139, because Eastern Michigan alone holds 238
   * contacts and swallowed the whole page. Picking the representative per
   * school in the database is both correct and cheaper.
   *
   * Preference order within a school: someone with a job title, then
   * someone with a name, then alphabetical — a titled human is a better
   * first touch than whichever row was inserted first. */
  const result = await db.execute(sql`
    SELECT DISTINCT ON (s.id)
      c.id            AS contact_id,
      c.name          AS contact_name,
      c.title         AS contact_title,
      c.email         AS email,
      s.name          AS school_name,
      s.state         AS state,
      coalesce(l.score, 0) AS score,
      EXISTS (
        SELECT 1 FROM emails e
        WHERE e.lead_id = l.id AND e.status = 'pending_approval'
      ) AS has_draft
    FROM contacts c
    JOIN schools s ON s.id = c.school_id
    JOIN leads   l ON l.school_id = s.id AND l.tenant_id = c.tenant_id
    WHERE c.tenant_id = ${auth.tenant.id}
      AND c.email_confidence = 'found'
      AND c.email IS NOT NULL
      AND s.disqualified_at IS NULL
    ORDER BY s.id, (c.title IS NULL), (c.name IS NULL), c.email
  `);

  const candidates: BatchCandidate[] = (result as unknown as Record<string, unknown>[])
    .map((r) => ({
      contactId: String(r.contact_id),
      contactName: (r.contact_name as string) ?? null,
      contactTitle: (r.contact_title as string) ?? null,
      email: String(r.email),
      schoolName: String(r.school_name),
      state: (r.state as string) ?? null,
      score: Number(r.score ?? 0),
      hasDraft: Boolean(r.has_draft),
    }))
    .filter((c) => !isGenericLocalpart(c.email.split("@")[0]))
    .sort((a, b) => b.score - a.score || a.schoolName.localeCompare(b.schoolName));

  const [connection] = await db
    .select({ id: emailConnections.id })
    .from(emailConnections)
    .where(
      and(eq(emailConnections.tenantId, auth.tenant.id), eq(emailConnections.status, "active")),
    );

  return (
    <div>
      <OutreachNav active="/outreach/batch" />
      <h1 className="mb-1 text-2xl font-semibold">Batch</h1>
      <p className="mb-6 max-w-3xl text-sm text-muted">
        One template, many prospects — but each email is rendered against{" "}
        <span className="text-ink/85">that {vocab.nounLower}&apos;s own research</span>, so a batch of forty
        is forty different emails that happen to share a structure, not one body copied forty
        times. Prospects already awaiting approval are shown greyed out rather than hidden, so the
        list matches what you expect to see.
      </p>
      <BatchComposer
        candidates={candidates}
        templates={templates}
        hasMailbox={Boolean(connection)}
      />
    </div>
  );
}
