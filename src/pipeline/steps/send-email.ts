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
import { nextEmailStep, nextStepRunAfter, packSequence, sequenceStepDef } from "@/pipeline/sequence";
import { getPack, getTenant, sequenceShouldStop, setLeadStage } from "./shared";
import { leads } from "@/db/schema";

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

  // NEW-contact cap (blueprint §14.1's pilot rule: ≤N first-touch contacts
  // per sender per day; follow-ups exempt). OPT-IN via settings — absent =
  // off, so existing tenants are governed by dailySendCap alone.
  const newContactCap = tenant.settings.dailyNewContactCap;
  if (newContactCap !== undefined && (email.sequenceStep ?? 1) === 1) {
    const [firstTouchesToday] = await db
      .select({ count: dsql<number>`count(distinct ${emails.contactId})::int` })
      .from(emails)
      .where(
        and(
          eq(emails.tenantId, job.tenantId),
          eq(emails.status, "sent"),
          eq(emails.sequenceStep, 1),
          gte(emails.sentAt, new Date(Date.now() - 24 * 60 * 60 * 1000)),
        ),
      );
    if ((firstTouchesToday?.count ?? 0) >= newContactCap) {
      // Stay approved; retry tomorrow — same semantics as the send cap.
      throw new Error(`daily new-contact cap (${newContactCap}) reached — retrying later`);
    }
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

  // Recheck authoritative events immediately before sending (the spec's
  // pre-touch rule): a reply or stage change since approval cancels the
  // send instead of talking over the prospect. Runs AFTER every existing
  // gate (kill switch → approved → confidence → suppression → cap →
  // connection) so nothing above it changes behavior.
  const [leadRow] = await db.select().from(leads).where(eq(leads.id, email.leadId));
  if (leadRow) {
    const stopReason = await sequenceShouldStop(job.tenantId, email.leadId, leadRow.schoolId);
    if (stopReason) {
      await db
        .update(emails)
        .set({ status: "cancelled", lastError: `sequence stopped (${stopReason})` })
        .where(eq(emails.id, email.id));
      console.log(`[send_email] ${emailId}: sequence stopped (${stopReason}), cancelled`);
      await emitActivity(
        job.tenantId,
        "email_sent",
        `Send to ${contact.name ?? contact.email} cancelled — ${stopReason.replaceAll("_", " ")}`,
        { leadId: email.leadId, meta: { cancelled: true, stopReason, step: email.sequenceStep } },
      );
      return;
    }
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

  // Chain the next sequence step (packs with config.sequence only — the
  // live esports pack has none, so this whole block is a no-op there). The
  // next draft job is scheduled at the sequence's day offset, weekend-
  // rolled; it re-checks stops at draft time and lands in pending_approval
  // like any other draft — the chain never sends anything on its own.
  const pack = await getPack();
  const seq = packSequence(pack.config);
  // Only pipeline drafts (template/reach) advance the cadence — a one-off
  // composed or hand-written email must never kick off the 13-day chain.
  if (seq && leadRow && email.draftSource !== "manual") {
    const sentStepDef = sequenceStepDef(seq, email.sequenceStep);
    const upcoming = nextEmailStep(seq, email.sequenceStep);
    if (sentStepDef && upcoming) {
      const runAfter = nextStepRunAfter(
        new Date(),
        sentStepDef.day,
        upcoming.next.day,
        seq.businessDaysOnly ?? true,
      );
      await enqueueJob(
        job.tenantId,
        "draft_email",
        { schoolId: leadRow.schoolId, step: upcoming.next.step },
        { dedupeKey: `draft_email:${leadRow.schoolId}:step${upcoming.next.step}`, runAfter },
      );
      // Surface the manual (LinkedIn) steps between the two emails as
      // activity-feed tasks — done by a human or not at all, never automated.
      for (const manual of upcoming.manualBetween) {
        if (!manual.note) continue;
        await emitActivity(
          job.tenantId,
          "pipeline_kicked",
          `Manual step ${manual.step} (day ${manual.day}) for ${contact.name ?? contact.email}: ${manual.note}`,
          { leadId: email.leadId, meta: { step: manual.step, channel: manual.channel } },
        );
      }
      console.log(
        `[send_email] next sequence step ${upcoming.next.step} queued for ${runAfter.toISOString()}`,
      );
    }
  }
}
