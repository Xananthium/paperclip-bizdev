/** Immediate suppression (blueprint §14.1): suppressing an address is one
 * atomic intent — record the suppression AND cancel every not-yet-sent email
 * to that address right now, not at the next send-gate check. CAN-SPAM
 * allows 10 business days to honor an opt-out; we suppress at receipt time
 * instead, and the acceptance test pins that ("an explicit opt-out cancels
 * every pending email immediately").
 *
 * All suppression writers go through here: the unsubscribe route, bounce
 * handling, reply-sentiment opt-outs, and manual suppression. The send gate
 * and sequenceShouldStop remain as backstops for anything queued later. */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { contacts, emails, suppressions, type EmailStatus } from "@/db/schema";
import { emitAudit } from "@/audit/emit";

const CANCELLABLE: EmailStatus[] = ["draft", "pending_approval", "approved"];

export interface SuppressInput {
  tenantId: string;
  email: string;
  reason: "unsubscribe" | "bounce" | "manual";
  /** Where it came from: "unsubscribe_link", "reply_opt_out", "hard_bounce",
   * "manual", "inbound_form". Free text, stored on the row + audit. */
  source: string;
  /** Set when a human acted; absent for system suppression. */
  actorUserId?: string;
}

/** Returns the number of emails cancelled. Idempotent: re-suppressing an
 * already-suppressed address just re-runs the (empty) cancel sweep. */
export async function suppressAndCancel(input: SuppressInput): Promise<number> {
  const address = input.email.toLowerCase();

  await db
    .insert(suppressions)
    .values({
      tenantId: input.tenantId,
      email: address,
      reason: input.reason,
      source: input.source,
    })
    .onConflictDoNothing();

  // Every not-yet-sent email whose recipient contact carries this address.
  const pending = await db
    .select({ id: emails.id, status: emails.status })
    .from(emails)
    .innerJoin(contacts, eq(emails.contactId, contacts.id))
    .where(
      and(
        eq(emails.tenantId, input.tenantId),
        eq(contacts.email, address),
        inArray(emails.status, CANCELLABLE),
      ),
    );

  if (pending.length > 0) {
    await db
      .update(emails)
      .set({ status: "cancelled" satisfies EmailStatus })
      .where(
        inArray(
          emails.id,
          pending.map((e) => e.id),
        ),
      );
  }

  await emitAudit({
    tenantId: input.tenantId,
    eventType: "consent.suppressed",
    entityType: "suppression",
    entityId: address,
    actorUserId: input.actorUserId ?? null,
    payload: {
      reason: input.reason,
      source: input.source,
      cancelledEmailIds: pending.map((e) => e.id),
    },
  });

  return pending.length;
}
