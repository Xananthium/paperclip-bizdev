import {
  pgTable,
  uuid,
  text,
  timestamp,
  jsonb,
  index,
  integer,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { tenants } from "./core";
import { leads, contacts } from "./schools";
import { emailTemplates } from "./packs";

export const emailConnections = pgTable("email_connections", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
  provider: text("provider", { enum: ["gmail_oauth", "smtp", "microsoft_oauth"] }).notNull(),
  fromEmail: text("from_email").notNull(),
  fromName: text("from_name"),
  /** AES-256-GCM ciphertext of provider-specific credentials JSON. */
  credentialsEncrypted: text("credentials_encrypted").notNull(),
  status: text("status", { enum: ["active", "error", "needs_reauth"] })
    .notNull()
    .default("active"),
  lastError: text("last_error"),
  lastPolledAt: timestamp("last_polled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type EmailStatus =
  | "draft"
  | "pending_approval"
  | "approved"
  | "sent"
  | "failed"
  | "cancelled";

export type DraftSource = "template" | "reach" | "manual";

/** Provenance of a REACH (LLM) draft, shown in Approvals so the reviewer
 * judges the model's actual reasoning, not a reconstruction. */
export interface ReachMeta {
  model: string;
  /** Which evidence objects the model says it used (ids from the prompt). */
  evidenceUsed: string[];
  claimFlags: string[];
  rationale: string;
  followUpCondition: string;
  /** 10-dimension rubric result from the judge pass. */
  judge?: { total: number; scores: Record<string, number>; pass: boolean };
}

export const emails = pgTable(
  "emails",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    leadId: uuid("lead_id").notNull().references(() => leads.id),
    contactId: uuid("contact_id").notNull().references(() => contacts.id),
    connectionId: uuid("connection_id").references(() => emailConnections.id),
    templateId: uuid("template_id").references(() => emailTemplates.id),
    subject: text("subject").notNull(),
    bodyHtml: text("body_html").notNull(),
    bodyText: text("body_text").notNull(),
    status: text("status").$type<EmailStatus>().notNull().default("draft"),
    /** How the draft was produced. `template` = deterministic render,
     * `reach` = LLM draft that passed lint + judge, `manual` = hand-written
     * in Approvals ("write my own"). Historical hand-edits predating this
     * column stay `template` — templateId=null already marks them. */
    draftSource: text("draft_source").$type<DraftSource>().notNull().default("template"),
    reachMeta: jsonb("reach_meta").$type<ReachMeta>(),
    providerMessageId: text("provider_message_id"),
    providerThreadId: text("provider_thread_id"),
    messageIdHeader: text("message_id_header"),
    trackingToken: text("tracking_token").notNull().unique(),
    /** Which sequence step (1-indexed, email steps only run through here)
     * this draft belongs to. Packs without a config.sequence stay at 1. */
    sequenceStep: integer("sequence_step").notNull().default(1),
    lastError: text("last_error"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    openedAt: timestamp("opened_at", { withTimezone: true }),
    repliedAt: timestamp("replied_at", { withTimezone: true }),
    /** Classified when the reply is polled (LLM when the tenant has an AI
     * provider, keyword rules otherwise; null = pre-classifier reply).
     * Feeds ENGAGEMENT_WEIGHTS: a "yes let's talk" and a "remove me" must
     * not score the same 3 points. */
    replySentiment: text("reply_sentiment", {
      enum: ["positive", "neutral", "negative", "opt_out"],
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("emails_tenant_status_ix").on(t.tenantId, t.status),
    index("emails_lead_ix").on(t.leadId),
    // Insights ranges on (tenant, sent_at) constantly — outreach reports.
    index("emails_tenant_sent_ix").on(t.tenantId, t.sentAt),
  ],
);

export const emailEvents = pgTable(
  "email_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    emailId: uuid("email_id").notNull().references(() => emails.id),
    type: text("type", { enum: ["open", "reply", "bounce", "send", "error"] }).notNull(),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("email_events_email_ix").on(t.emailId)],
);

export const suppressions = pgTable(
  "suppressions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    email: text("email").notNull(),
    reason: text("reason", { enum: ["unsubscribe", "bounce", "manual"] }).notNull(),
    /** Suppression scope (blueprint §6.4): what the entry silences. `email`
     * (default, today's behavior) blocks the one address; `domain` blocks
     * every address at it. Channel scopes arrive with those channels. */
    scope: text("scope", { enum: ["email", "domain"] }).notNull().default("email"),
    /** Where the suppression came from (free text: "unsubscribe_link",
     * "reply_opt_out", "hard_bounce", "manual", "inbound_form"). */
    source: text("source"),
    /** Optional end of a timed restriction (e.g. wrong_timing snooze). Null =
     * permanent — the default, and the only value CAN-SPAM opt-outs may use. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("suppressions_tenant_email_ux").on(t.tenantId, t.email)],
);
