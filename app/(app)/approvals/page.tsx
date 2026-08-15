import Link from "next/link";
import { redirect } from "next/navigation";
import { and, asc, desc, eq, isNull, or } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { getAccountVocab, type AccountVocab } from "@/packs/vocab";
import { db } from "@/db/client";
import { emails, emailTemplates, leads, schools, contacts, tenants, type ScoreBreakdownEntry } from "@/db/schema";
import type { Explanation } from "@/scoring/spec";
import { positiveLabels } from "@/scoring/breakdown-compat";
import { isSendingEnabled } from "@/env";
import { DraftActions } from "../_components/DraftActions";
import { OutreachNav } from "../outreach/_components/OutreachNav";

export const dynamic = "force-dynamic";

/** Compact REACH rationale for a pending draft — Objective / Evidence used /
 * Why it's relevant / Follow-up condition — derived entirely from data
 * already on the row (score breakdown), no new query. Mirrors the same
 * evidence-vs-inference discipline as the research summary: only the
 * positive-weight signals already on file are cited, never invented facts
 * about the school. */
function buildReachRationale(
  accountName: string,
  scoreBreakdown: ScoreBreakdownEntry[] | Explanation,
  vocab: AccountVocab,
): { objective: string; evidenceUsed: string; whyRelevant: string; followUp: string } {
  const positives = positiveLabels(scoreBreakdown);
  const evidenceUsed = positives.length ? positives.join("; ") : "No qualifying signals on file.";
  const angle = vocab.education ? "sim racing" : "the offer";
  const whyRelevant = positives.length
    ? `${accountName}'s existing signals suggest ${angle} could be a natural next step or opening conversation.`
    : "No confirmed signal yet — this message tests whether the topic is relevant at all.";

  return {
    objective: `Test whether ${accountName} is open to ${angle} — earn a reply or a correction.`,
    evidenceUsed,
    whyRelevant,
    followUp:
      'Only follow up (day 4) with a new detail or a different interpretation — never a "just bumping this."',
  };
}

export default async function ApprovalsPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const vocab = await getAccountVocab();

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
      summary: leads.summary,
      scoreBreakdown: leads.scoreBreakdown,
      templateId: emails.templateId,
      draftSource: emails.draftSource,
      reachMeta: emails.reachMeta,
    })
    .from(emails)
    .innerJoin(leads, eq(emails.leadId, leads.id))
    .innerJoin(schools, eq(leads.schoolId, schools.id))
    .innerJoin(contacts, eq(emails.contactId, contacts.id))
    .where(and(eq(emails.tenantId, auth.tenant.id), eq(emails.status, "pending_approval")))
    .orderBy(desc(leads.score));

  // Offered per draft so a reviewer can swap wording without leaving the
  // queue. A tenant with its own templates sees only those, matching what
  // the pipeline uses at draft time.
  const templateRows = await db
    .select()
    .from(emailTemplates)
    .where(or(eq(emailTemplates.tenantId, auth.tenant.id), isNull(emailTemplates.tenantId)))
    .orderBy(asc(emailTemplates.key), asc(emailTemplates.variant));
  const ownTemplates = templateRows.filter((t) => t.tenantId);
  const templateOptions = (ownTemplates.length > 0 ? ownTemplates : templateRows).map((t) => ({
    id: t.id,
    key: t.key,
    variant: t.variant,
    subjectTemplate: t.subjectTemplate,
  }));

  // Approved sends that the worker failed closed (kill switch, no mailbox,
  // suppression, cap). Without this list an approval that couldn't send just
  // vanishes from the queue — the operator must SEE the outcome, especially
  // while live-monitoring a beta test.
  const failedRows = await db
    .select({
      id: emails.id,
      subject: emails.subject,
      lastError: emails.lastError,
      schoolName: schools.name,
      contactEmail: contacts.email,
      createdAt: emails.createdAt,
    })
    .from(emails)
    .innerJoin(leads, eq(emails.leadId, leads.id))
    .innerJoin(schools, eq(leads.schoolId, schools.id))
    .innerJoin(contacts, eq(emails.contactId, contacts.id))
    .where(and(eq(emails.tenantId, auth.tenant.id), eq(emails.status, "failed")))
    .orderBy(desc(emails.createdAt))
    .limit(10);

  const sendingEnabled = isSendingEnabled();

  // The redraft button only appears when a model could actually answer —
  // i.e. the tenant has connected an AI provider in Settings → AI.
  const [tenantRow] = await db.select().from(tenants).where(eq(tenants.id, auth.tenant.id));
  const reachAvailable = Boolean(tenantRow?.settings.aiProvider);

  return (
    <div className="max-w-3xl">
      {/* Approvals is a tab of Outreach as well as its own sidebar entry, so
          it carries the same tab bar — without this, clicking through from
          Outreach made the tabs vanish and stranded you. */}
      <OutreachNav active="/approvals" />
      <h1 className="mb-2 text-2xl font-semibold">Approvals</h1>
      <p className="mb-6 text-sm text-muted">
        Nothing sends without your sign-off. Review each draft, then approve or cancel.
      </p>

      {/* Kill switch banner. Loud and above everything else — approving a
          draft while this is up still flips the row to "approved" but the
          worker will fail it closed with no provider ever called. */}
      {!sendingEnabled && (
        <div className="mb-6 rounded-xl border-2 border-danger bg-danger/10 p-4">
          <p className="text-sm font-bold text-danger">✕ Sending is disabled on this instance</p>
          <p className="mt-1 text-xs text-danger">
            No email can leave this environment. It&apos;s safe to approve, cancel, or edit
            drafts below — nothing will be delivered until sending is turned on for this
            deployment.
          </p>
        </div>
      )}

      {failedRows.length > 0 && (
        <div className="mb-6 rounded-xl border border-amber/60 bg-amber/10 p-4">
          <p className="mb-2 text-sm font-semibold text-amber">
            ▲ {failedRows.length} approved email{failedRows.length === 1 ? "" : "s"} could not send
          </p>
          <ul className="space-y-1 text-xs text-muted">
            {failedRows.map((f) => (
              <li key={f.id}>
                <span className="text-ink/85">{f.schoolName}</span> → {f.contactEmail}
                {f.lastError ? <> — <span className="text-amber">{f.lastError}</span></> : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="space-y-4">
        {rows.map((row) => {
          const isReach = row.draftSource === "reach" && row.reachMeta;
          const rationale = buildReachRationale(row.schoolName, row.scoreBreakdown, vocab);
          return (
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
                {isReach ? (
                  <span
                    className="rounded-full bg-teal/15 px-2.5 py-0.5 text-[11px] font-semibold text-teal"
                    title="Written by the REACH drafting model from this lead's evidence, then scored by an automated judge. You are still the final gate."
                  >
                    REACH · judge {row.reachMeta?.judge?.total ?? "—"}/40
                  </span>
                ) : (
                  <span className="rounded-full bg-raised px-2.5 py-0.5 text-[11px] font-medium text-muted">
                    {row.draftSource === "manual" ? "hand-written" : "template"}
                  </span>
                )}
              </div>
              <div className="mb-1 text-sm font-medium">{row.subject}</div>
              <pre className="mb-4 whitespace-pre-wrap rounded-lg bg-raised/40 p-3 text-sm text-ink/70">
                {row.bodyText}
              </pre>
              {isReach && row.reachMeta ? (
                // For a REACH draft, show the model's ACTUAL account of
                // itself — not a reconstruction from the score breakdown.
                <div className="mb-4 space-y-0.5 text-xs text-muted">
                  <p>
                    <span className="font-medium">Why this angle:</span> {row.reachMeta.rationale || "—"}
                  </p>
                  <p>
                    <span className="font-medium">Evidence used:</span>{" "}
                    {row.reachMeta.evidenceUsed.length ? row.reachMeta.evidenceUsed.join(", ") : "—"}
                  </p>
                  {row.reachMeta.claimFlags.length > 0 && (
                    <p className="text-amber">
                      <span className="font-medium">Verify before approving:</span>{" "}
                      {row.reachMeta.claimFlags.join("; ")}
                    </p>
                  )}
                  <p>
                    <span className="font-medium">Follow-up condition:</span>{" "}
                    {row.reachMeta.followUpCondition || "—"}
                  </p>
                </div>
              ) : (
                <div className="mb-4 space-y-0.5 text-xs text-muted">
                  <p>
                    <span className="font-medium">Objective:</span> {rationale.objective}
                  </p>
                  <p>
                    <span className="font-medium">Evidence used:</span> {rationale.evidenceUsed}
                  </p>
                  <p>
                    <span className="font-medium">Why it&apos;s relevant:</span> {rationale.whyRelevant}
                  </p>
                  <p>
                    <span className="font-medium">Follow-up condition:</span> {rationale.followUp}
                  </p>
                </div>
              )}
              <DraftActions
                emailId={row.id}
                templates={templateOptions}
                currentTemplateId={row.templateId}
                subject={row.subject}
                bodyText={row.bodyText}
                reachAvailable={reachAvailable}
              />
            </div>
          );
        })}
        {rows.length === 0 && (
          <p className="rounded-xl border border-dashed border-edge p-8 text-center text-muted/70">
            No drafts waiting for approval.
          </p>
        )}
      </div>
    </div>
  );
}
