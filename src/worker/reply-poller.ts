/** Reply polling: every ~5 min, each active connection's provider is asked
 * for inbox messages since last poll; replies are matched to sent emails by
 * Message-ID (In-Reply-To) or provider thread id, flipping the lead to
 * "replied". Bounce-ish senders (mailer-daemon) create suppressions. */
import { and, eq, gt, isNotNull, ne } from "drizzle-orm";
import { db } from "@/db/client";
import { emailConnections, emails, emailEvents, leads, suppressions, contacts, tenants } from "@/db/schema";
import { requireEmailProvider } from "@/adapters/email/registry";
import { emitActivity } from "@/activity/emit";
import { enqueueJob } from "@/worker/queue";
import { classifyReplySentiment } from "@/engagement/reply-sentiment";

const LOOKBACK_MS = 1000 * 60 * 60 * 24 * 7;

export async function pollRepliesOnce(): Promise<void> {
  const connections = await db
    .select()
    .from(emailConnections)
    .where(eq(emailConnections.status, "active"));

  for (const conn of connections) {
    const provider = requireEmailProvider(conn.provider);
    if (!provider.pollReplies) continue;
    const since = conn.lastPolledAt ?? new Date(Date.now() - LOOKBACK_MS);

    try {
      const replies = await provider.pollReplies(conn, since);
      for (const reply of replies) {
        // Match on In-Reply-To Message-ID first, then provider thread.
        const conditions = [];
        if (reply.inReplyToMessageId) {
          conditions.push(eq(emails.messageIdHeader, reply.inReplyToMessageId));
        }
        if (conditions.length === 0 && reply.providerThreadId) {
          conditions.push(eq(emails.providerThreadId, reply.providerThreadId));
        }
        if (conditions.length === 0) continue;

        const [sent] = await db
          .select()
          .from(emails)
          .where(
            and(
              eq(emails.tenantId, conn.tenantId),
              eq(emails.status, "sent"),
              conditions[0],
            ),
          );
        if (!sent) continue;

        const isBounce = /mailer-daemon|postmaster/i.test(reply.from);
        if (isBounce) {
          const [contact] = await db
            .select()
            .from(contacts)
            .where(eq(contacts.id, sent.contactId));
          if (contact?.email) {
            await db
              .insert(suppressions)
              .values({
                tenantId: conn.tenantId,
                email: contact.email.toLowerCase(),
                reason: "bounce",
              })
              .onConflictDoNothing();
          }
          await db.insert(emailEvents).values({
            emailId: sent.id,
            type: "bounce",
            meta: { from: reply.from, snippet: reply.snippet },
          });
          continue;
        }

        if (!sent.repliedAt) {
          // Classify BEFORE recording so the sentiment lands on the same
          // rescore this reply triggers below. Any provider failure falls
          // back to keyword rules inside the classifier — never throws.
          const [tenantRow] = await db.select().from(tenants).where(eq(tenants.id, conn.tenantId));
          const sentiment = tenantRow
            ? await classifyReplySentiment(
                { id: tenantRow.id, settings: tenantRow.settings },
                reply.snippet,
              )
            : "neutral";
          await db
            .update(emails)
            .set({ repliedAt: reply.receivedAt, replySentiment: sentiment })
            .where(eq(emails.id, sent.id));
          await db.insert(emailEvents).values({
            emailId: sent.id,
            type: "reply",
            meta: { from: reply.from, snippet: reply.snippet.slice(0, 500), sentiment },
          });
          if (sentiment === "opt_out") {
            const [contact] = await db
              .select()
              .from(contacts)
              .where(eq(contacts.id, sent.contactId));
            if (contact?.email) {
              await db
                .insert(suppressions)
                .values({
                  tenantId: conn.tenantId,
                  email: contact.email.toLowerCase(),
                  reason: "unsubscribe",
                })
                .onConflictDoNothing();
            }
          }
          await db
            .update(leads)
            .set({ stage: "replied", updatedAt: new Date() })
            .where(
              and(eq(leads.id, sent.leadId), ne(leads.stage, "won"), ne(leads.stage, "lost")),
            );
          // A reply moves the engagement component; without an explicit
          // rescore the +points only land whenever something unrelated
          // happens to rescore this school. Keyed per replied email — the
          // !repliedAt guard above means this fires once per reply.
          const [leadRow] = await db
            .select({ schoolId: leads.schoolId })
            .from(leads)
            .where(eq(leads.id, sent.leadId));
          if (leadRow) {
            await enqueueJob(conn.tenantId, "score_lead", { schoolId: leadRow.schoolId }, {
              dedupeKey: `score_lead:${leadRow.schoolId}:reply:${sent.id}`,
            });
          }
          console.log(`[reply-poller] reply from ${reply.from}`);
          await emitActivity(conn.tenantId, "email_replied", `Reply received from ${reply.from}`, {
            leadId: sent.leadId,
            meta: { snippet: reply.snippet.slice(0, 200) },
          });
        }
      }

      await db
        .update(emailConnections)
        .set({ lastPolledAt: new Date() })
        .where(eq(emailConnections.id, conn.id));
    } catch (err) {
      console.error(`[reply-poller] connection ${conn.id} failed:`, err);
      await db
        .update(emailConnections)
        .set({
          lastError: err instanceof Error ? err.message : String(err),
        })
        .where(eq(emailConnections.id, conn.id));
    }
  }
}
