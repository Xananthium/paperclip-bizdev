/** Send an APPROVED email. Hard gates, enforced here (not just the UI):
 * status must be exactly "approved"; recipient must not be suppressed;
 * contact email must be scraped-verbatim ("found"); tenant daily cap.
 * Adds the open-tracking pixel + List-Unsubscribe header at send time. */
import { and, eq, gte, sql as dsql } from "drizzle-orm";
import { db } from "@/db/client";
import {
  emails,
  emailConnections,
  suppressions,
  contacts,
  emailEvents,
} from "@/db/schema";
import { requireEmailProvider } from "@/adapters/email/registry";
import { enqueueJob, type Job } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";
import { isSendingEnabled } from "@/env";
import { getTenant, setLeadStage } from "./shared";

export async function sendEmailStep(job: Job): Promise<void> {
  const emailId = String(job.payload.emailId ?? "");
  const [email] = await db.select().from(emails).where(eq(emails.id, emailId));
  if (!email) throw new Error(`email ${emailId} not found`);
  if (email.tenantId !== job.tenantId) throw new Error("tenant mismatch");

  // Kill switch, checked before anything else that could touch a provider.
  // Fail closed: only the literal "true" proceeds.
  if (!isSendingEnabled()) {
    await db
      .update(emails)
      .set({ status: "failed", lastError: "sending disabled on this instance" })
      .where(eq(emails.id, email.id));
    return;
  }

  if (email.status !== "approved") {
    console.log(`[send_email] ${emailId}: status=${email.status}, refusing`);
    return;
  }

  const [contact] = await db
    .select()
    .from(contacts)
    .where(eq(contacts.id, email.contactId));
  if (!contact?.email || contact.emailConfidence !== "found") {
    await db
      .update(emails)
      .set({ status: "cancelled", lastError: "contact email not verbatim-found" })
      .where(eq(emails.id, email.id));
    return;
  }

  const [suppressed] = await db
    .select()
    .from(suppressions)
    .where(
      and(
        eq(suppressions.tenantId, job.tenantId),
        eq(suppressions.email, contact.email.toLowerCase()),
      ),
    );
  if (suppressed) {
    await db
      .update(emails)
      .set({ status: "cancelled", lastError: `suppressed (${suppressed.reason})` })
      .where(eq(emails.id, email.id));
    console.log(`[send_email] ${emailId}: recipient suppressed, cancelled`);
    return;
  }

  const tenant = await getTenant(job.tenantId);
  const cap = tenant.settings.dailySendCap ?? 25;
  const [sentToday] = await db
    .select({ count: dsql<number>`count(*)::int` })
    .from(emails)
    .where(
      and(
        eq(emails.tenantId, job.tenantId),
        eq(emails.status, "sent"),
        gte(emails.sentAt, new Date(Date.now() - 24 * 60 * 60 * 1000)),
      ),
    );
  if ((sentToday?.count ?? 0) >= cap) {
    // Past the cap: push this send to tomorrow, stay approved.
    throw new Error(`daily send cap (${cap}) reached — retrying later`);
  }

  if (!email.connectionId) {
    await db
      .update(emails)
      .set({ status: "failed", lastError: "no email connection configured" })
      .where(eq(emails.id, email.id));
    return;
  }
  const [connection] = await db
    .select()
    .from(emailConnections)
    .where(eq(emailConnections.id, email.connectionId));
  if (!connection || connection.status !== "active") {
    await db
      .update(emails)
      .set({ status: "failed", lastError: "email connection unavailable" })
      .where(eq(emails.id, email.id));
    return;
  }

  const baseUrl = process.env.APP_BASE_URL ?? "http://localhost:3200";
  const pixel = `<img src="${baseUrl}/api/t/open/${email.trackingToken}" width="1" height="1" alt="" style="display:none"/>`;
  const htmlWithPixel = email.bodyHtml.includes("</div>")
    ? email.bodyHtml.replace(/<\/div>\s*$/, `${pixel}</div>`)
    : email.bodyHtml + pixel;

  const provider = requireEmailProvider(connection.provider);
  const result = await provider.send(connection, {
    to: contact.email,
    subject: email.subject,
    text: email.bodyText,
    html: htmlWithPixel,
    headers: {
      "List-Unsubscribe": `<${baseUrl}/api/u/${email.trackingToken}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  });

  await db
    .update(emails)
    .set({
      status: "sent",
      sentAt: new Date(),
      providerMessageId: result.providerMessageId,
      providerThreadId: result.providerThreadId,
      messageIdHeader: result.messageIdHeader,
    })
    .where(eq(emails.id, email.id));
  await db.insert(emailEvents).values({
    emailId: email.id,
    type: "send",
    meta: { to: contact.email, provider: connection.provider },
  });
  await setLeadStage(email.leadId, "sent");
  await enqueueJob(job.tenantId, "track_followup", { leadId: email.leadId }, {
    dedupeKey: `track_followup:${email.id}`,
  });
  console.log(`[send_email] sent to ${contact.email}`);
  await emitActivity(job.tenantId, "email_sent", `Email sent to ${contact.name ?? contact.email}`, {
    leadId: email.leadId,
    meta: { subject: email.subject },
  });
}
