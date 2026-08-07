import { NextResponse } from "next/server";
import { and, asc, eq, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import {
  emails,
  emailTemplates,
  emailConnections,
  contacts,
  schools,
  leads,
  signals,
  signalDefs,
  tenants,
  signalVisible,
} from "@/db/schema";
import { withAuth } from "@/auth/api";
import { renderTemplate } from "@/templates/render";
import { buildSlots } from "@/templates/slots";

const patchSchema = z.union([
  /** Swap this draft to a different template/variant and re-render it. */
  z.object({ templateId: z.string().uuid() }),
  /** Hand-edit the draft. */
  z.object({
    subject: z.string().min(3).max(300),
    bodyText: z.string().min(10).max(20_000),
  }),
]);

function textToHtml(text: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#222">${text
    .split(/\n{2,}/)
    .map(
      (p) =>
        `<p>${esc(p)
          .replace(/\n/g, "<br/>")
          .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')}</p>`,
    )
    .join("")}</div>`;
}

/** Change a draft before approving it — either by switching template or by
 * editing the words directly.
 *
 * ONLY while the draft is still pending approval. Once approved, the email
 * is either queued or gone, and rewriting it under the approver would mean
 * the thing that was signed off is not the thing that goes out.
 *
 * The tracking token is REUSED on re-render, so the unsubscribe link in the
 * new body is the same working link — minting a new one would leave a
 * previously-shown URL pointing at nothing. */
export const PATCH = withAuth(async (req, auth, params) => {
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const [email] = await db
    .select()
    .from(emails)
    .where(and(eq(emails.id, params.id), eq(emails.tenantId, auth.tenant.id)));
  if (!email) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (email.status !== "pending_approval") {
    return NextResponse.json(
      { error: "not_editable", detail: `This draft is ${email.status.replace(/_/g, " ")}.` },
      { status: 409 },
    );
  }

  // --- hand-edited ---
  if ("subject" in parsed.data) {
    const [updated] = await db
      .update(emails)
      .set({
        subject: parsed.data.subject,
        bodyText: parsed.data.bodyText,
        bodyHtml: textToHtml(parsed.data.bodyText),
        // A hand-edited draft is no longer "what template X produces" —
        // nor what the model produced, so REACH provenance comes off too.
        templateId: null,
        draftSource: "manual",
        reachMeta: null,
      })
      .where(eq(emails.id, email.id))
      .returning();
    return NextResponse.json({ email: updated, edited: true });
  }

  // --- re-render from a different template ---
  const [template] = await db
    .select()
    .from(emailTemplates)
    .where(
      and(
        eq(emailTemplates.id, parsed.data.templateId),
        or(eq(emailTemplates.tenantId, auth.tenant.id), isNull(emailTemplates.tenantId)),
      ),
    );
  if (!template) return NextResponse.json({ error: "unknown_template" }, { status: 404 });

  const [row] = await db
    .select({ contact: contacts, school: schools, lead: leads })
    .from(emails)
    .innerJoin(contacts, eq(emails.contactId, contacts.id))
    .innerJoin(schools, eq(contacts.schoolId, schools.id))
    .innerJoin(leads, eq(emails.leadId, leads.id))
    .where(eq(emails.id, email.id));
  if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const detected = await db
    .select({ key: signalDefs.key, label: signalDefs.label, matchedText: signals.matchedText })
    .from(signals)
    .innerJoin(signalDefs, eq(signals.signalDefId, signalDefs.id))
    .where(and(eq(signals.schoolId, row.school.id), signalVisible()));

  const [connection] = await db
    .select()
    .from(emailConnections)
    .where(
      and(eq(emailConnections.tenantId, auth.tenant.id), eq(emailConnections.status, "active")),
    )
    .orderBy(asc(emailConnections.createdAt));
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, auth.tenant.id));

  const rendered = renderTemplate({
    subjectTemplate: template.subjectTemplate,
    bodyTemplate: template.bodyTemplate,
    requiredSlots: template.requiredSlots,
    slots: buildSlots({
      school: row.school,
      contact: row.contact,
      lead: row.lead,
      tenant,
      connection,
      detectedSignals: detected,
      trackingToken: email.trackingToken,
      baseUrl: process.env.APP_BASE_URL ?? "http://localhost:3200",
    }),
  });
  if (!rendered.ok) {
    return NextResponse.json(
      { error: "template_gap", detail: `Missing: ${rendered.missingSlots.join(", ")}` },
      { status: 422 },
    );
  }

  const [updated] = await db
    .update(emails)
    .set({
      templateId: template.id,
      subject: rendered.subject,
      bodyText: rendered.text,
      bodyHtml: rendered.html,
      // Switching to a template makes this a template draft again, whatever
      // produced the previous body.
      draftSource: "template",
      reachMeta: null,
    })
    .where(eq(emails.id, email.id))
    .returning();

  return NextResponse.json({ email: updated, templateKey: template.key, variant: template.variant });
});
