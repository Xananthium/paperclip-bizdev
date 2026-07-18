import { redirect, notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { leads, schools, contacts, signals, signalDefs, emails, notes } from "@/db/schema";
import { NoteForm } from "../../_components/NoteForm";
import { StageSelect } from "../../_components/StageSelect";
import { ApproveButtons } from "../../_components/ApproveButtons";
import { ActivityFeed } from "../../_components/ActivityFeed";

export const dynamic = "force-dynamic";

export default async function LeadDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const { id } = await params;

  const [lead] = await db
    .select()
    .from(leads)
    .where(and(eq(leads.id, id), eq(leads.tenantId, auth.tenant.id)));
  if (!lead) notFound();

  const [school] = await db.select().from(schools).where(eq(schools.id, lead.schoolId));
  const [contactRows, signalRows, emailRows, noteRows] = await Promise.all([
    db
      .select()
      .from(contacts)
      .where(and(eq(contacts.schoolId, lead.schoolId), eq(contacts.tenantId, auth.tenant.id))),
    db
      .select({
        label: signalDefs.label,
        matchedText: signals.matchedText,
        sourceUrl: signals.sourceUrl,
      })
      .from(signals)
      .innerJoin(signalDefs, eq(signals.signalDefId, signalDefs.id))
      .where(eq(signals.schoolId, lead.schoolId)),
    db.select().from(emails).where(eq(emails.leadId, lead.id)).orderBy(desc(emails.createdAt)),
    db.select().from(notes).where(eq(notes.leadId, lead.id)).orderBy(desc(notes.createdAt)),
  ]);

  return (
    <div className="max-w-4xl">
      <div className="mb-6 flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold">{school.name}</h1>
          <div className="text-sm text-muted">
            {school.type === "high_school" ? "High school" : "College"}
            {school.city ? ` · ${school.city}` : ""}
            {school.state ? `, ${school.state}` : ""} ·{" "}
            {school.websiteUrl ? (
              <a href={school.websiteUrl} className="text-primary-hi hover:underline" target="_blank">
                {school.websiteUrl}
              </a>
            ) : (
              "no website"
            )}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right">
            <div className="text-3xl font-bold text-primary-hi">{lead.score}</div>
            <div className="text-xs text-muted">lead score</div>
          </div>
          <StageSelect leadId={lead.id} stage={lead.stage} />
        </div>
      </div>

      {lead.summary && (
        <p className="mb-6 rounded-lg bg-surface p-4 text-sm text-ink/85 border border-edge">
          {lead.summary}
        </p>
      )}

      <h2 className="mb-2 text-lg font-medium">Score breakdown</h2>
      <div className="mb-6 overflow-hidden rounded-xl border border-edge bg-surface">
        <table className="w-full text-sm">
          <tbody>
            {lead.scoreBreakdown.map((entry, i) => (
              <tr key={i} className="border-t border-edge/60 first:border-t-0">
                <td className="px-4 py-2 font-medium">{entry.label}</td>
                <td className={`px-4 py-2 font-semibold ${entry.weight >= 0 ? "text-teal" : "text-danger"}`}>
                  {entry.weight >= 0 ? `+${entry.weight}` : entry.weight}
                </td>
                <td className="px-4 py-2 text-muted">
                  {entry.matchedText ? `“…${entry.matchedText.slice(0, 120)}…”` : ""}
                  {entry.sourceUrl && (
                    <>
                      {" "}
                      <a href={entry.sourceUrl} target="_blank" className="text-primary-hi hover:underline">
                        source
                      </a>
                    </>
                  )}
                </td>
              </tr>
            ))}
            {lead.scoreBreakdown.length === 0 && (
              <tr><td className="px-4 py-4 text-muted/70">Not scored yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <h2 className="mb-2 text-lg font-medium">Contacts</h2>
      <div className="mb-6 overflow-hidden rounded-xl border border-edge bg-surface">
        <table className="w-full text-sm">
          <tbody>
            {contactRows.map((c) => (
              <tr key={c.id} className="border-t border-edge/60 first:border-t-0">
                <td className="px-4 py-2 font-medium">{c.name ?? "—"}</td>
                <td className="px-4 py-2">{c.title ?? "—"}</td>
                <td className="px-4 py-2">{c.email}</td>
                <td className="px-4 py-2 text-xs">
                  <span className={c.emailConfidence === "found" ? "text-teal" : "text-amber"}>
                    {c.emailConfidence}
                  </span>
                </td>
              </tr>
            ))}
            {contactRows.length === 0 && (
              <tr><td className="px-4 py-4 text-muted/70">No contacts found.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <h2 className="mb-2 text-lg font-medium">Emails</h2>
      <div className="mb-6 space-y-3">
        {emailRows.map((e) => (
          <div key={e.id} className="rounded-xl border border-edge bg-surface p-4">
            <div className="mb-1 flex items-center justify-between">
              <span className="font-medium">{e.subject}</span>
              <span className="text-xs text-muted">
                {e.status}
                {e.sentAt ? ` · sent ${e.sentAt.toLocaleString()}` : ""}
                {e.openedAt ? " · opened" : ""}
                {e.repliedAt ? " · replied" : ""}
              </span>
            </div>
            <pre className="whitespace-pre-wrap text-sm text-ink/70">{e.bodyText}</pre>
            {e.status === "pending_approval" && (
              <div className="mt-3">
                <ApproveButtons emailId={e.id} />
              </div>
            )}
          </div>
        ))}
        {emailRows.length === 0 && <p className="text-sm text-muted/70">No emails yet.</p>}
      </div>

      <h2 className="mb-2 text-lg font-medium">Research history</h2>
      <div className="mb-6">
        <ActivityFeed schoolId={school.id} compact />
      </div>

      <h2 className="mb-2 text-lg font-medium">Notes</h2>
      <div className="mb-3 space-y-2">
        {noteRows.map((n) => (
          <div key={n.id} className="rounded-lg border border-edge bg-surface p-3 text-sm">
            <div className="text-ink/85">{n.body}</div>
            <div className="mt-1 text-xs text-muted/70">{n.createdAt.toLocaleString()}</div>
          </div>
        ))}
      </div>
      <NoteForm leadId={lead.id} />
    </div>
  );
}
