import {
  pgTable,
  uuid,
  text,
  timestamp,
  jsonb,
  index,
} from "drizzle-orm/pg-core";
import { tenants } from "./core";
import { schools, leads } from "./schools";

export type ActivityType =
  | "pipeline_kicked"
  | "crawl_started"
  | "page_fetched"
  | "crawl_finished"
  | "crawl_failed"
  | "signal_detected"
  | "contact_found"
  | "needle_decision"
  | "lead_scored"
  | "summary_built"
  | "draft_created"
  | "email_sent"
  | "email_opened"
  | "email_replied"
  | "unsubscribed";

/** The customer-visible work log. Curated events, NOT raw worker stdout —
 * this is what makes the GUI feel alive. */
export const activityEvents = pgTable(
  "activity_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    schoolId: uuid("school_id").references(() => schools.id),
    leadId: uuid("lead_id").references(() => leads.id),
    type: text("type").$type<ActivityType>().notNull(),
    message: text("message").notNull(),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("activity_tenant_created_ix").on(t.tenantId, t.createdAt)],
);

export interface PaperclipIntegrationConfig {
  baseUrl: string;
  apiKey: string;
  companyId?: string;
  defaultAgentId?: string;
}

/** Per-tenant external integrations (config encrypted at rest). */
export const integrations = pgTable("integrations", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
  kind: text("kind", { enum: ["paperclip_agents"] }).notNull(),
  configEncrypted: text("config_encrypted").notNull(),
  status: text("status", { enum: ["unverified", "active", "error"] })
    .notNull()
    .default("unverified"),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
