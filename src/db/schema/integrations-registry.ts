import { pgTable, uuid, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { tenants } from "./core";

/** Integration registry (blueprint §10): the truth record about every
 * connector. A system may be NAMED as supported — in sales copy, templates,
 * or product-truth claims — only while its registry row is `passing`.
 * Connectors are built behind versioned interfaces first; the name is
 * published only after the record is complete and its last test passed. */
export const integrationRegistry = pgTable(
  "integration_registry",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    /** Canonical system key: "contact_form", "email_provider",
     * "reply_inbox", "crawler", "linkedin_manual", "saleor", "stripe",
     * "printful"… */
    system: text("system").notNull(),
    /** Objects/events in scope, e.g. "lead/request/utm", "send/bounce/reply". */
    object: text("object").notNull(),
    direction: text("direction", {
      enum: ["inbound", "outbound", "both", "manual"],
    }).notNull(),
    authKind: text("auth_kind"),
    rateLimit: text("rate_limit"),
    owner: text("owner"),
    status: text("status", {
      enum: ["planned", "building", "passing", "failing", "retired"],
    })
      .notNull()
      .default("planned"),
    lastTestAt: timestamp("last_test_at", { withTimezone: true }),
    /** Known limitations + approved public-claim wording. */
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("integration_registry_tenant_system_ux").on(t.tenantId, t.system)],
);

export type IntegrationRegistryEntry = typeof integrationRegistry.$inferSelect;
