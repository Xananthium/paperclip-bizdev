/** Draft the outreach email: template + slots filled from research data.
 * The draft lands in pending_approval — the automated pipeline ENDS here.
 * A human approves in the UI before send_email is ever enqueued. */
import { randomBytes } from "node:crypto";
import { and, eq, isNull, or } from "drizzle-orm";
import { db } from "@/db/client";
import { emails, emailTemplates, emailConnections, leads } from "@/db/schema";
import { renderTemplate, buildEvidenceSentence } from "@/templates/render";
import { emitActivity } from "@/activity/emit";
import type { Job } from "@/worker/queue";
import { ensureLead, getPack, getSchool, getTenant, sendableContact, setLeadStage } from "./shared";

export async function draftEmailStep(job: Job): Promise<void> {
  const schoolId = String(job.payload.schoolId ?? "");
  const school = await getSchool(schoolId);
  const tenant = await getTenant(job.tenantId);
  const pack = await getPack();
  const lead = await ensureLead(job.tenantId, school.id);

  const contact = await sendableContact(job.tenantId, school.id);
  if (!contact || !contact.email) {
    console.log(`[draft_email] ${school.name}: no sendable contact, skipping`);
    return;
  }

  // One active draft per lead.
  const existing = await db
    .select({ id: emails.id })
    .from(emails)
    .where(and(eq(emails.leadId, lead.id), eq(emails.status, "pending_approval")));
  if (existing.length > 0) return;

  const hasEsports = lead.scoreBreakdown.some(
    (b) => b.signalKey === "esports_program",
  );
  const templateKey = hasEsports ? "intro_sim_racing" : "intro_no_esports_yet";

  // Tenant-specific template override wins over the pack default.
  const templates = await db
    .select()
    .from(emailTemplates)
    .where(
      and(
        eq(emailTemplates.key, templateKey),
        or(eq(emailTemplates.tenantId, job.tenantId), isNull(emailTemplates.tenantId)),
      ),
    );
  const template =
    templates.find((t) => t.tenantId === job.tenantId) ?? templates[0];
  if (!template) throw new Error(`template ${templateKey} not found`);

  const [connection] = await db
    .select()
    .from(emailConnections)
    .where(
      and(
        eq(emailConnections.tenantId, job.tenantId),
        eq(emailConnections.status, "active"),
      ),
    );

  const trackingToken = randomBytes(16).toString("base64url");
  const baseUrl = process.env.APP_BASE_URL ?? "http://localhost:3200";

  const greetingName =
    contact.name?.split(" ")[0] ??
    (contact.title ? contact.title : "there");
  const slots: Record<string, string> = {
    contact_greeting: `Hi ${greetingName}`,
    contact_title: contact.title ?? "",
    school_name: school.name,
    signal_evidence_sentence: buildEvidenceSentence(school.name, lead.scoreBreakdown),
    sender_name: connection?.fromName ?? tenant.name,
    sender_company: tenant.branding.productName ?? tenant.name,
    sender_postal_address:
      (tenant.branding as { postalAddress?: string }).postalAddress ??
      "(set your postal address in Settings → Branding)",
    unsubscribe_url: `${baseUrl}/api/u/${trackingToken}`,
  };

  const rendered = renderTemplate({
    subjectTemplate: template.subjectTemplate,
    bodyTemplate: template.bodyTemplate,
    requiredSlots: template.requiredSlots,
    slots,
  });
  if (!rendered.ok) {
    throw new Error(
      `template ${templateKey} missing slots: ${rendered.missingSlots.join(", ")}`,
    );
  }

  await db.insert(emails).values({
    tenantId: job.tenantId,
    leadId: lead.id,
    contactId: contact.id,
    connectionId: connection?.id,
    templateId: template.id,
    subject: rendered.subject,
    bodyHtml: rendered.html,
    bodyText: rendered.text,
    status: "pending_approval",
    trackingToken,
  });

  await setLeadStage(lead.id, "drafted");
  await db.update(leads).set({ updatedAt: new Date() }).where(eq(leads.id, lead.id));
  console.log(`[draft_email] ${school.name}: draft ready for approval (${contact.email})`);
  await emitActivity(
    job.tenantId,
    "draft_created",
    `Draft ready for ${school.name} → ${contact.name ?? contact.email} — awaiting your approval`,
    { schoolId: school.id, leadId: lead.id, meta: { template: templateKey } },
  );
}
