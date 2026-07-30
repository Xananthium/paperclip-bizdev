import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { contacts, schools, leads, emails, emailConnections, suppressions } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { enqueueJob } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";
import { isGenericLocalpart } from "@/crawler/contacts";
import { isSendingEnabled } from "@/env";

const composeSchema = z.object({
  contactId: z.string().uuid(),
  subject: z.string().min(3).max(300),
  bodyText: z.string().min(10).max(20_000),
  /** false = park it in Approvals like a pipeline draft. */
  sendNow: z.boolean().default(false),
});

function textToHtml(text: string): string {
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const paragraphs = text.split(/\n{2,}/).map((p) => {
    const withBreaks = esc(p).replace(/\n/g, "<br/>");
    return `<p>${withBreaks.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')}</p>`;
  });
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#222">${paragraphs.join("")}</div>`;
}

/** Write and optionally send a one-off email to a known contact.
 *
 * The pipeline's drafts are machine-written and therefore need a human to
 * approve them. This one is human-written, so composing IS the human
 * decision and `sendNow` is allowed to skip the approvals queue.
 *
 * What it does NOT skip: every safety gate in send_email — suppression,
 * verbatim-found address, an active connection, the daily cap, and the
 * environment switch. Those exist to protect the recipient and the sending
 * domain, not to second-guess the author.
 *
 * The unsubscribe link and postal address are appended HERE rather than
 * being left to whoever is typing. Commercial email needs both, and a
 * footer you have to remember is a footer that eventually goes missing. */
export const POST = withAuth(async (req, auth) => {
  const parsed = composeSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const body = parsed.data;

  const [row] = await db
    .select({
      contact: contacts,
      school: schools,
    })
    .from(contacts)
    .innerJoin(schools, eq(contacts.schoolId, schools.id))
    .where(and(eq(contacts.id, body.contactId), eq(contacts.tenantId, auth.tenant.id)));
  if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const { contact, school } = row;

  if (school.disqualifiedAt) {
    return NextResponse.json(
      { error: "disqualified", detail: `${school.name} has been ruled out as a prospect.` },
      { status: 422 },
    );
  }
  if (!contact.email || contact.emailConfidence !== "found") {
    return NextResponse.json(
      { error: "unverified_contact", detail: "That address was never read off a real page." },
      { status: 422 },
    );
  }
  if (isGenericLocalpart(contact.email.split("@")[0])) {
    return NextResponse.json(
      { error: "generic_inbox", detail: "That is a shared inbox — pick a named person." },
      { status: 422 },
    );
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
    return NextResponse.json(
      { error: "suppressed", detail: `That address is suppressed (${suppressed.reason}).` },
      { status: 422 },
    );
  }

  // A lead is required by the schema and is the right home for the thread.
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

  const [connection] = await db
    .select()
    .from(emailConnections)
    .where(
      and(eq(emailConnections.tenantId, auth.tenant.id), eq(emailConnections.status, "active")),
    )
    .orderBy(asc(emailConnections.createdAt));

  if (body.sendNow && !connection) {
    return NextResponse.json(
      {
        error: "no_mailbox",
        detail: "No mailbox is connected yet — Settings → Email connections. Saved nothing.",
      },
      { status: 422 },
    );
  }

  const trackingToken = randomBytes(16).toString("base64url");
  const baseUrl = process.env.APP_BASE_URL ?? "http://localhost:3200";
  const postal = (auth.tenant.branding as { postalAddress?: string }).postalAddress ?? "";
  const footer = `\n\n—\nIf you'd rather not hear from me:\n${baseUrl}/api/u/${trackingToken}${
    postal ? `\n${postal}` : ""
  }`;
  const fullText = `${body.bodyText.trimEnd()}${footer}`;

  const [email] = await db
    .insert(emails)
    .values({
      tenantId: auth.tenant.id,
      leadId: lead.id,
      contactId: contact.id,
      connectionId: connection?.id,
      subject: body.subject,
      bodyText: fullText,
      bodyHtml: textToHtml(fullText),
      status: body.sendNow ? "approved" : "pending_approval",
      trackingToken,
    })
    .returning();

  if (body.sendNow) {
    await enqueueJob(auth.tenant.id, "send_email", { emailId: email.id }, {
      dedupeKey: `send_email:${email.id}`,
    });
  }

  await emitActivity(
    auth.tenant.id,
    body.sendNow ? "email_sent" : "draft_created",
    body.sendNow
      ? `${auth.user.email} sent a one-off email to ${contact.name ?? contact.email} at ${school.name}`
      : `${auth.user.email} wrote a draft to ${contact.name ?? contact.email} at ${school.name}`,
    { schoolId: school.id, leadId: lead.id, meta: { emailId: email.id, manual: true } },
  );

  return NextResponse.json({
    email,
    queued: body.sendNow,
    // Honest about what happens next rather than implying delivery.
    note: body.sendNow
      ? isSendingEnabled()
        ? "Queued for delivery."
        : "Queued, but sending is switched off for this environment."
      : "Saved to Approvals.",
  });
});
