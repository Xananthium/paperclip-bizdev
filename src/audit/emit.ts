/** Audit emitter: one INSERT per event, append-only by construction — this
 * module exposes no update or delete, and nothing else in the codebase may
 * touch `audit_events` directly. Unlike activity telemetry, a failed audit
 * write is LOUD (it rethrows): an action whose audit trail cannot be
 * recorded should fail rather than proceed unrecorded, because the audit
 * log is the compliance evidence for sends, consent, and pricing. */
import { db } from "@/db/client";
import { auditEvents } from "@/db/schema";

export interface AuditInput {
  tenantId: string;
  /** Dot-namespaced, e.g. "email.sent", "consent.suppressed",
   * "deal.stage_changed", "sequence.stopped", "quote.approved". */
  eventType: string;
  entityType: string;
  entityId: string;
  /** Null/absent = system action (worker, pipeline, webhook). */
  actorUserId?: string | null;
  payload?: Record<string, unknown>;
}

export async function emitAudit(input: AuditInput): Promise<void> {
  await db.insert(auditEvents).values({
    tenantId: input.tenantId,
    actorUserId: input.actorUserId ?? null,
    eventType: input.eventType,
    entityType: input.entityType,
    entityId: input.entityId,
    payload: input.payload ?? {},
  });
}
