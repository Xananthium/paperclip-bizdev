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
  /** One per completed league-feed sweep. Carries the FULL per-source
   * health snapshot in `meta`, which is what Settings → Discovery renders
   * instead of re-fetching every third-party feed on page load. */
  | "feed_swept"
  /** One per enrichment tactic tried, so the Needs-research worklist can
   * show what was already attempted instead of just "nothing found". */
  | "enrichment_attempted"
  /** A human added or confirmed a contact by hand off the real site. */
  | "contact_verified"
  /** A human ruled an account out (or put it back in play). */
  | "school_disqualified"
  /** A human vetoed one piece of evidence — excluded from scoring + REACH. */
  | "signal_invalidated"
  /** A public inbound form created or refreshed an account (teardown/contact
   * request) — carries the 24h due target in meta. */
  | "inbound_received"
  | "draft_created"
  | "email_sent"
  | "email_opened"
  | "email_replied"
  | "unsubscribed"
  | "deal_stage_changed"
  | "collection_recorded"
  | "account_registered"
  | "protection_accepted"
  | "protection_rejected"
  | "protection_expired"
  /** Insights: a scheduled report finished materializing (link in meta). */
  | "insight_report_ready"
  /** Insights: a threshold alert fired. */
  | "insight_alert_triggered";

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

/** BYO AI provider credentials. Optional — the product runs fully without
 * one. Only the secret lives here; the non-secret provider/model/base-URL
 * choices live in `tenants.settings` so no page load has to decrypt. */
export interface AiIntegrationConfig {
  provider: "openai" | "anthropic" | "openrouter" | "custom";
  apiKey: string;
  /** Required for `custom`; an override for the others. */
  baseUrl?: string;
  model?: string;
}

export type IntegrationKind = "paperclip_agents" | "ai_provider";

/** Per-tenant external integrations (config encrypted at rest).
 *
 * `kind` is a plain text column with a drizzle-side enum, so widening the
 * union above needs no migration — verified with `drizzle-kit generate`. */
export const integrations = pgTable("integrations", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
  kind: text("kind", { enum: ["paperclip_agents", "ai_provider"] }).notNull(),
  configEncrypted: text("config_encrypted").notNull(),
  status: text("status", { enum: ["unverified", "active", "error"] })
    .notNull()
    .default("unverified"),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
