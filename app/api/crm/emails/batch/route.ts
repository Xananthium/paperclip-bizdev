import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import {
  contacts,
  schools,
  leads,
  emails,
  emailTemplates,
  emailConnections,
  suppressions,
  signals,
  signalDefs,
  tenants,
  signalVisible,
} from "@/db/schema";
import { withAuth } from "@/auth/api";
import { renderTemplate } from "@/templates/render";
import { buildSlots } from "@/templates/slots";
import { enqueueJob } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";
import { isGenericLocalpart } from "@/crawler/contacts";

/** Deliberately capped. A batch tool with no ceiling is how a mistake
 * becomes a thousand mistakes, and the daily send cap would throttle it
 * anyway — better to be told up front than to queue 800 emails that dribble
 * out over a month. */
const MAX_BATCH = 100;

const batchSchema = z.object({
  templateId: z.string().uuid(),
  contactIds: z.array(z.string().uuid()).min(1).max(MAX_BATCH),
  /** Default false: a batch lands in Approvals unless explicitly sent. */
  sendNow: z.boolean().default(false),
});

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

/** One template, many prospects — each rendered against ITS OWN research.
 *
 * This is not a mail merge of one fixed body: every recipient gets the
 * evidence sentence built from the signals detected on their own school, so
 * a batch of forty is forty different emails that happen to share a
 * structure.
 *
 * Every recipient passes the same checks the single composer applies, and a
 * recipient that fails is REPORTED rather than silently dropped — quietly
 * skipping people is how you end up believing you contacted a school you
 * never did.
 */
export const POST = withAuth(async (req, auth) => {
  const parsed = batchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_request", detail: `Between 1 and ${MAX_BATCH} recipients.` },
      { status: 400 },
    );
  }
  const { templateId, contactIds, sendNow } = parsed.data;

  const [template] = await db
    .select()
    .from(emailTemplates)
    .where(
      and(
        eq(emailTemplates.id, templateId),
        or(eq(emailTemplates.tenantId, auth.tenant.id), isNull(emailTemplates.tenantId)),
      ),
    );
  if (!template) return NextResponse.json({ error: "unknown_template" }, { status: 404 });

  const [connection] = await db
    .select()
    .from(emailConnections)
    .where(
      and(eq(emailConnections.tenantId, auth.tenant.id), eq(emailConnections.status, "active")),
    )
    .orderBy(asc(emailConnections.createdAt));
  if (sendNow && !connection) {
    return NextResponse.json(
      { error: "no_mailbox", detail: "No mailbox is connected yet. Nothing was created." },
      { status: 422 },
    );
  }

  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, auth.tenant.id));
  const baseUrl = process.env.APP_BASE_URL ?? "http://localhost:3200";

  const rows = await db
    .select({ contact: contacts, school: schools })
    .from(contacts)
    .innerJoin(schools, eq(contacts.schoolId, schools.id))
    .where(and(eq(contacts.tenantId, auth.tenant.id), inArray(contacts.id, contactIds)));

  const created: string[] = [];
  const skipped: { school: string; reason: string }[] = [];

  for (const { contact, school } of rows) {
    if (school.disqualifiedAt) {
      skipped.push({ school: school.name, reason: "ruled out as a prospect" });
      continue;
    }
    if (!contact.email || contact.emailConfidence !== "found") {
      skipped.push({ school: school.name, reason: "address was never read off a real page" });
      continue;
    }
    if (isGenericLocalpart(contact.email.split("@")[0])) {
      skipped.push({ school: school.name, reason: "shared inbox" });
      continue;
    }
    const [suppressed] = await db
      .select({ reason: suppressions.reason })
      .from(suppressions)
      .where(
        and(
          eq(suppressions.tenantId, auth.tenant.id),
          eq(suppressions.email, contact.email.toLowerCase()),
        ),
      );
    if (suppressed) {
      skipped.push({ school: school.name, reason: `suppressed (${suppressed.reason})` });
      continue;
    }

    let [lead] = await db
      .select()
      .from(leads)
      .where(and(eq(leads.tenantId, auth.tenant.id), eq(leads.schoolId, school.id)));
    if (!lead) {
      [lead] = await db
        .insert(leads)
        .values({ tenantId: auth.tenant.id, schoolId: school.id })
        .returning();
    }

    // One live draft per lead, matching the pipeline's rule — a batch must
    // not stack a second pending email on someone already queued.
    const [existing] = await db
      .select({ id: emails.id })
      .from(emails)
      .where(and(eq(emails.leadId, lead.id), eq(emails.status, "pending_approval")));
    if (existing) {
      skipped.push({ school: school.name, reason: "already has a draft awaiting approval" });
      continue;
    }

    const detected = await db
      .select({ key: signalDefs.key, label: signalDefs.label, matchedText: signals.matchedText })
      .from(signals)
      .innerJoin(signalDefs, eq(signals.signalDefId, signalDefs.id))
      .where(and(eq(signals.schoolId, school.id), signalVisible()));

    const trackingToken = randomBytes(16).toString("base64url");
    const rendered = renderTemplate({
      subjectTemplate: template.subjectTemplate,
      bodyTemplate: template.bodyTemplate,
      requiredSlots: template.requiredSlots,
      slots: buildSlots({
        school,
        contact,
        lead,
        tenant,
        connection,
        detectedSignals: detected,
        trackingToken,
        baseUrl,
      }),
    });
    if (!rendered.ok) {
      skipped.push({ school: school.name, reason: `template gap: ${rendered.missingSlots.join(", ")}` });
      continue;
    }

    const [email] = await db
      .insert(emails)
      .values({
        tenantId: auth.tenant.id,
        leadId: lead.id,
        contactId: contact.id,
        connectionId: connection?.id,
        templateId: template.id,
        subject: rendered.subject,
        bodyText: rendered.text,
        bodyHtml: textToHtml(rendered.text),
        status: sendNow ? "approved" : "pending_approval",
        trackingToken,
      })
      .returning();
    created.push(email.id);

    if (sendNow) {
      await enqueueJob(auth.tenant.id, "send_email", { emailId: email.id }, {
        dedupeKey: `send_email:${email.id}`,
      });
    }
  }

  await emitActivity(
    auth.tenant.id,
    sendNow ? "email_sent" : "draft_created",
    `${auth.user.email} ${sendNow ? "sent" : "prepared"} a batch of ${created.length} email(s)` +
      (skipped.length ? `, skipping ${skipped.length}` : ""),
    { meta: { created: created.length, skipped, templateKey: template.key } },
  );

  return NextResponse.json({ created: created.length, skipped, sendNow });
});
