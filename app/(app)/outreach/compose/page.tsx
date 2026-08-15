import { redirect } from "next/navigation";
import { and, asc, eq, isNull, or } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { getAccountVocab } from "@/packs/vocab";
import { db } from "@/db/client";
import { emailConnections, emailTemplates, contacts, schools, personas } from "@/db/schema";
import { OutreachNav } from "../_components/OutreachNav";
import { ComposeForm } from "../_components/ComposeForm";

export const dynamic = "force-dynamic";

export default async function ComposePage({
  searchParams,
}: {
  searchParams: Promise<{ contactId?: string }>;
}) {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const vocab = await getAccountVocab();
  const params = await searchParams;

  // Arriving from a prospect page: preselect who this is for, so you never
  // have to remember which account you clicked from.
  let initialContact = null;
  if (params.contactId) {
    const [hit] = await db
      .select({
        id: contacts.id,
        name: contacts.name,
        title: contacts.title,
        email: contacts.email,
        schoolName: schools.name,
        state: schools.state,
        personaName: personas.name,
      })
      .from(contacts)
      .innerJoin(schools, eq(contacts.schoolId, schools.id))
      .leftJoin(personas, eq(contacts.personaId, personas.id))
      .where(and(eq(contacts.id, params.contactId), eq(contacts.tenantId, auth.tenant.id)));
    if (hit?.email) initialContact = { ...hit, email: hit.email };
  }

  const templateRows = await db
    .select()
    .from(emailTemplates)
    .where(or(eq(emailTemplates.tenantId, auth.tenant.id), isNull(emailTemplates.tenantId)))
    .orderBy(asc(emailTemplates.key), asc(emailTemplates.variant));
  const own = templateRows.filter((t) => t.tenantId);
  const templates = (own.length > 0 ? own : templateRows).map((t) => ({
    id: t.id,
    key: t.key,
    variant: t.variant,
    subjectTemplate: t.subjectTemplate,
  }));

  const [connection] = await db
    .select({ fromEmail: emailConnections.fromEmail })
    .from(emailConnections)
    .where(
      and(eq(emailConnections.tenantId, auth.tenant.id), eq(emailConnections.status, "active")),
    );

  const postal = (auth.tenant.branding as { postalAddress?: string }).postalAddress ?? "";

  return (
    <div>
      <OutreachNav active="/outreach/compose" />
      <h1 className="mb-1 text-2xl font-semibold">New email</h1>
      <p className="mb-6 max-w-3xl text-sm text-muted">
        A one-off email to someone already in the system. Unlike a pipeline draft this is written
        by you, so sending it does not need a second approval — but it still passes every safety
        check: suppression list, verbatim-found address, and the daily cap.
      </p>

      {connection ? (
        <p className="mb-6 text-sm text-muted">
          Sending as <span className="text-ink/85">{connection.fromEmail}</span>.
        </p>
      ) : (
        <div className="mb-6 rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm">
          <span className="font-medium text-amber">No mailbox connected yet.</span>{" "}
          <span className="text-ink/85">
            You can write and save to Approvals, but nothing can be delivered until a mailbox is
            added in Settings → Email connections.
          </span>
        </div>
      )}

      <ComposeForm
        postalAddress={postal}
        templates={templates}
        initialContact={initialContact}
        accountNoun={vocab.nounLower}
      />
    </div>
  );
}
