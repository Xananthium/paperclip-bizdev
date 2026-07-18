import Link from "next/link";
import { redirect } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { emails, leads, schools, contacts } from "@/db/schema";
import { ApproveButtons } from "../_components/ApproveButtons";

export const dynamic = "force-dynamic";

export default async function ApprovalsPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");

  const rows = await db
    .select({
      id: emails.id,
      subject: emails.subject,
      bodyText: emails.bodyText,
      leadId: leads.id,
      score: leads.score,
      schoolName: schools.name,
      contactName: contacts.name,
      contactTitle: contacts.title,
      contactEmail: contacts.email,
    })
    .from(emails)
    .innerJoin(leads, eq(emails.leadId, leads.id))
    .innerJoin(schools, eq(leads.schoolId, schools.id))
    .innerJoin(contacts, eq(emails.contactId, contacts.id))
    .where(and(eq(emails.tenantId, auth.tenant.id), eq(emails.status, "pending_approval")))
    .orderBy(desc(leads.score));

  return (
    <div className="max-w-3xl">
      <h1 className="mb-2 text-2xl font-semibold">Approvals</h1>
      <p className="mb-6 text-sm text-muted">
        Nothing sends without your sign-off. Review each draft, then approve or cancel.
      </p>
      <div className="space-y-4">
        {rows.map((row) => (
          <div key={row.id} className="rounded-xl border border-edge bg-surface p-5">
            <div className="mb-2 flex items-center justify-between">
              <div>
                <Link href={`/leads/${row.leadId}`} className="font-medium text-primary-hi hover:underline">
                  {row.schoolName}
                </Link>{" "}
                <span className="text-sm text-muted">
                  → {row.contactName ?? row.contactEmail}
                  {row.contactTitle ? ` (${row.contactTitle})` : ""} · score {row.score}
                </span>
              </div>
            </div>
            <div className="mb-1 text-sm font-medium">{row.subject}</div>
            <pre className="mb-4 whitespace-pre-wrap rounded-lg bg-raised/40 p-3 text-sm text-ink/70">
              {row.bodyText}
            </pre>
            <ApproveButtons emailId={row.id} />
          </div>
        ))}
        {rows.length === 0 && (
          <p className="rounded-xl border border-dashed border-edge p-8 text-center text-muted/70">
            No drafts waiting for approval.
          </p>
        )}
      </div>
    </div>
  );
}
