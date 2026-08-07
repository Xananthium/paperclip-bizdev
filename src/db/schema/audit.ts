import { pgTable, uuid, text, timestamp, jsonb, index } from "drizzle-orm/pg-core";
import { tenants } from "./core";

/** Append-only audit history (blueprint §12): the immutable record of every
 * consequential state change — sends, consent/suppression, stage moves,
 * quote/pricing changes, approvals, exports, deletions. Distinct from
 * `activity_events` (a curated, customer-visible work log that may be
 * pruned): audit rows are evidence, never UI copy, and NOTHING may update
 * or delete them — there is deliberately no update path in code.
 *
 * The row shape follows the blueprint's canonical event envelope:
 * event_type is dot-namespaced (`sequence.stopped`, `email.sent`,
 * `consent.suppressed`, `deal.stage_changed`, `quote.approved` …),
 * entity_type/entity_id point at the subject row, payload carries the
 * event-specific facts, and actor_user_id is null for system actions. */
export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    /** Null = the system (worker/pipeline) acted; set = a human did. */
    actorUserId: uuid("actor_user_id"),
    eventType: text("event_type").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("audit_events_tenant_type_ix").on(t.tenantId, t.eventType, t.occurredAt),
    index("audit_events_entity_ix").on(t.tenantId, t.entityType, t.entityId),
  ],
);

export type AuditEvent = typeof auditEvents.$inferSelect;
