/** Insights data-source registry — every queryable source, its code-owned
 * joins (many-to-one ONLY, so fan-out is structurally impossible), tenant
 * predicate, and allowlisted field catalog.
 *
 * Two facts here have no tenant_id of their own (email_events, signals):
 * their tenant predicate lives on a required tenant-carrying join, which is
 * why the predicate is a per-source declaration proven by test, not a
 * convention. */
import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import {
  emails,
  emailEvents,
  suppressions,
  leads,
  schools,
  contacts,
  signals,
  signalDefs,
  signalVisible,
  deals,
  dealStageHistory,
  dealCollections,
  aiUsage,
  users,
  emailTemplates,
  personas,
} from "@/db/schema";
import type { DataSourceDef, FieldDef } from "./types";

/* Shorthand builders keep the catalog readable. */
function dim(key: string, label: string, expr: FieldDef["expr"], type: FieldDef["type"], extra?: Partial<FieldDef>): FieldDef {
  return { key, label, expr, type, dimension: true, filterable: true, ...extra };
}
function col(key: string, label: string, expr: FieldDef["expr"], type: FieldDef["type"], extra?: Partial<FieldDef>): FieldDef {
  return { key, label, expr, type, dimension: false, filterable: true, ...extra };
}
function timeField(key: string, label: string, expr: FieldDef["expr"]): FieldDef {
  return { key, label, expr, type: "timestamp", dimension: true, filterable: true, timeDimension: true };
}

const DEAL_STAGES = [
  "target",
  "qualified",
  "discovery",
  "stakeholder_map",
  "program_design",
  "budget_procurement",
  "proposal_pilot",
  "contract_review",
  "closed_won",
  "closed_lost",
] as const;

const LEAD_STAGES = [
  "new",
  "crawled",
  "qualified",
  "contacts_found",
  "drafted",
  "approved",
  "sent",
  "replied",
  "won",
  "lost",
] as const;

const EMAIL_STATUSES = ["draft", "pending_approval", "approved", "sent", "failed", "cancelled"] as const;

/** Fresh visible evidence: the account has ≥1 signal passing signalVisible()
 * detected in the trailing 30 days. Thunked so `now` is fresh per compile;
 * composed FROM signalVisible() per its "one visibility rule" mandate. */
function hasFreshVisibleSignal(): SQL {
  return sql`exists (select 1 from ${signals} where ${signals.schoolId} = ${schools.id} and ${signalVisible()} and ${signals.detectedAt} > now() - interval '30 days')`;
}

function hasFoundContact(): SQL {
  return sql`exists (select 1 from ${contacts} where ${contacts.schoolId} = ${schools.id} and ${contacts.email} is not null and ${contacts.emailConfidence} = 'found')`;
}

export const DATA_SOURCES: Record<string, DataSourceDef> = {
  emails: {
    key: "emails",
    label: "Outreach emails",
    fact: emails,
    tenantPredicate: (tenantId) => eq(emails.tenantId, tenantId),
    joins: [
      { alias: "contact", table: contacts, on: eq(emails.contactId, contacts.id) },
      { alias: "lead", table: leads, on: eq(emails.leadId, leads.id) },
      { alias: "school", table: schools, on: eq(leads.schoolId, schools.id), via: "lead" },
      { alias: "template", table: emailTemplates, on: eq(emails.templateId, emailTemplates.id) },
      { alias: "persona", table: personas, on: eq(contacts.personaId, personas.id), via: "contact" },
    ],
    entityKeys: { message: "id", contact: "contact_id", account: "account_id", lead: "lead_id" },
    fields: {
      id: col("id", "Email id", emails.id, "text", { filterable: false }),
      contact_id: col("contact_id", "Contact id", emails.contactId, "text", { filterable: false }),
      lead_id: col("lead_id", "Lead id", emails.leadId, "text", { filterable: false }),
      account_id: col("account_id", "Account id", leads.schoolId, "text", { filterable: false, join: "lead" }),
      status: dim("status", "Status", emails.status, "enum", { enumValues: EMAIL_STATUSES }),
      draft_source: dim("draft_source", "Draft source", emails.draftSource, "enum", {
        enumValues: ["template", "reach", "manual"],
      }),
      sequence_step: dim("sequence_step", "Sequence step", emails.sequenceStep, "number"),
      reply_sentiment: dim("reply_sentiment", "Reply sentiment", emails.replySentiment, "enum", {
        enumValues: ["positive", "neutral", "negative", "opt_out"],
      }),
      template: dim("template", "Template", emailTemplates.key, "text", { join: "template" }),
      persona: dim("persona", "Persona", personas.name, "text", { join: "persona" }),
      state: dim("state", "State", schools.state, "text", { join: "school" }),
      account_type: dim("account_type", "Account type", schools.type, "enum", {
        join: "school",
        enumValues: ["high_school", "college", "library", "company"],
      }),
      score_tier: dim("score_tier", "Score tier", leads.scoreTier, "text", { join: "lead" }),
      created_at: timeField("created_at", "Drafted at", emails.createdAt),
      sent_at: timeField("sent_at", "Sent at", emails.sentAt),
      opened_at: col("opened_at", "Opened at", emails.openedAt, "timestamp"),
      replied_at: col("replied_at", "Replied at", emails.repliedAt, "timestamp"),
    },
  },

  email_events: {
    key: "email_events",
    label: "Email events",
    fact: emailEvents,
    // No tenant_id on the fact — the email join carries it.
    tenantPredicate: (tenantId) => eq(emails.tenantId, tenantId),
    requiredJoins: ["email"],
    joins: [{ alias: "email", table: emails, on: eq(emailEvents.emailId, emails.id) }],
    entityKeys: { message: "email_id" },
    fields: {
      email_id: col("email_id", "Email id", emailEvents.emailId, "text", { filterable: false }),
      type: dim("type", "Event type", emailEvents.type, "enum", {
        enumValues: ["open", "reply", "bounce", "send", "error"],
      }),
      sequence_step: dim("sequence_step", "Sequence step", emails.sequenceStep, "number", { join: "email" }),
      occurred_at: timeField("occurred_at", "Occurred at", emailEvents.occurredAt),
    },
  },

  suppressions: {
    key: "suppressions",
    label: "Suppressions",
    fact: suppressions,
    tenantPredicate: (tenantId) => eq(suppressions.tenantId, tenantId),
    entityKeys: { contact: "email" },
    fields: {
      email: col("email", "Address", suppressions.email, "text", { filterable: false }),
      reason: dim("reason", "Reason", suppressions.reason, "enum", {
        enumValues: ["unsubscribe", "bounce", "manual"],
      }),
      scope: dim("scope", "Scope", suppressions.scope, "enum", { enumValues: ["email", "domain"] }),
      source: dim("source", "Source", suppressions.source, "text"),
      created_at: timeField("created_at", "Added at", suppressions.createdAt),
    },
  },

  leads: {
    key: "leads",
    label: "Leads",
    fact: leads,
    tenantPredicate: (tenantId) => eq(leads.tenantId, tenantId),
    joins: [
      { alias: "school", table: schools, on: eq(leads.schoolId, schools.id) },
      { alias: "owner", table: users, on: eq(leads.ownerUserId, users.id) },
    ],
    entityKeys: { lead: "id", account: "account_id" },
    fields: {
      id: col("id", "Lead id", leads.id, "text", { filterable: false }),
      account_id: col("account_id", "Account id", leads.schoolId, "text", { filterable: false }),
      score: col("score", "Score", leads.score, "number"),
      eligible: col("eligible", "Eligible", leads.eligible, "boolean"),
      lead_stage: dim("lead_stage", "Lead stage", leads.stage, "enum", { enumValues: LEAD_STAGES }),
      score_tier: dim("score_tier", "Score tier", leads.scoreTier, "text"),
      owner: dim("owner", "Owner", users.name, "text", { join: "owner" }),
      state: dim("state", "State", schools.state, "text", { join: "school" }),
      account_type: dim("account_type", "Account type", schools.type, "enum", {
        join: "school",
        enumValues: ["high_school", "college", "library", "company"],
      }),
      account_source: dim("account_source", "Discovery source", schools.source, "enum", {
        join: "school",
        enumValues: ["csv", "nces", "league", "feed", "search", "manual"],
      }),
      created_at: timeField("created_at", "Created at", leads.createdAt),
    },
  },

  accounts: {
    key: "accounts",
    label: "Accounts",
    fact: schools,
    tenantPredicate: (tenantId) => eq(schools.tenantId, tenantId),
    entityKeys: { account: "id" },
    fields: {
      id: col("id", "Account id", schools.id, "text", { filterable: false }),
      state: dim("state", "State", schools.state, "text"),
      country: dim("country", "Country", schools.country, "text"),
      account_type: dim("account_type", "Account type", schools.type, "enum", {
        enumValues: ["high_school", "college", "library", "company"],
      }),
      account_source: dim("account_source", "Discovery source", schools.source, "enum", {
        enumValues: ["csv", "nces", "league", "feed", "search", "manual"],
      }),
      crawl_status: dim("crawl_status", "Crawl status", schools.crawlStatus, "text"),
      active: col("active", "Not disqualified", () => isNull(schools.disqualifiedAt) as unknown as SQL, "boolean"),
      disqualified_reason: dim("disqualified_reason", "Disqualified reason", schools.disqualifiedReason, "text"),
      has_found_contact: col("has_found_contact", "Has verified contact", hasFoundContact, "boolean"),
      has_fresh_visible_signal: col(
        "has_fresh_visible_signal",
        "Has fresh evidence (30d)",
        hasFreshVisibleSignal,
        "boolean",
      ),
      created_at: timeField("created_at", "Added at", schools.createdAt),
    },
  },

  contacts: {
    key: "contacts",
    label: "Contacts",
    fact: contacts,
    tenantPredicate: (tenantId) => eq(contacts.tenantId, tenantId),
    joins: [
      { alias: "school", table: schools, on: eq(contacts.schoolId, schools.id) },
      { alias: "persona", table: personas, on: eq(contacts.personaId, personas.id) },
    ],
    entityKeys: { contact: "id", account: "account_id" },
    fields: {
      id: col("id", "Contact id", contacts.id, "text", { filterable: false }),
      account_id: col("account_id", "Account id", contacts.schoolId, "text", { filterable: false }),
      email_confidence: dim("email_confidence", "Email confidence", contacts.emailConfidence, "enum", {
        enumValues: ["found", "inferred"],
      }),
      has_email: col("has_email", "Has email", () => sql`${contacts.email} is not null`, "boolean"),
      persona: dim("persona", "Persona", personas.name, "text", { join: "persona" }),
      state: dim("state", "State", schools.state, "text", { join: "school" }),
      created_at: timeField("created_at", "Found at", contacts.createdAt),
    },
  },

  signals: {
    key: "signals",
    label: "Evidence signals",
    fact: signals,
    // No tenant_id on the fact — the school join carries it.
    tenantPredicate: (tenantId) => eq(schools.tenantId, tenantId),
    requiredJoins: ["school"],
    joins: [
      { alias: "school", table: schools, on: eq(signals.schoolId, schools.id) },
      { alias: "signal_def", table: signalDefs, on: eq(signals.signalDefId, signalDefs.id) },
    ],
    // The ONE visibility rule — reports must agree with scoring.
    baseWhere: () => signalVisible(),
    entityKeys: { account: "school_id" },
    fields: {
      school_id: col("school_id", "Account id", signals.schoolId, "text", { filterable: false }),
      signal_key: dim("signal_key", "Signal", signalDefs.key, "text", { join: "signal_def" }),
      signal_label: dim("signal_label", "Signal label", signalDefs.label, "text", { join: "signal_def" }),
      evidence_type: dim("evidence_type", "Evidence type", signals.evidenceType, "enum", {
        enumValues: ["fact", "reported_claim", "inference", "unknown"],
      }),
      state: dim("state", "State", schools.state, "text", { join: "school" }),
      detected_at: timeField("detected_at", "Detected at", signals.detectedAt),
    },
  },

  deals: {
    key: "deals",
    label: "Deals",
    fact: deals,
    tenantPredicate: (tenantId) => eq(deals.tenantId, tenantId),
    joins: [
      { alias: "school", table: schools, on: eq(deals.schoolId, schools.id) },
      { alias: "owner", table: users, on: eq(deals.ownerUserId, users.id) },
    ],
    entityKeys: { deal: "id", account: "account_id" },
    fields: {
      id: col("id", "Deal id", deals.id, "text", { filterable: false }),
      account_id: col("account_id", "Account id", deals.schoolId, "text", { filterable: false }),
      deal_stage: dim("deal_stage", "Stage", deals.stage, "enum", { enumValues: DEAL_STAGES }),
      deal_value_cents: col("deal_value_cents", "Deal value", deals.dealValueCents, "number"),
      amount_confidence: dim("amount_confidence", "Amount confidence", deals.amountConfidence, "enum", {
        enumValues: ["estimated", "quoted", "committed"],
      }),
      loss_reason: dim("loss_reason", "Loss reason", deals.lossReason, "text"),
      owner: dim("owner", "Owner", users.name, "text", { join: "owner" }),
      state: dim("state", "State", schools.state, "text", { join: "school" }),
      is_open: col(
        "is_open",
        "Open",
        () => sql`${deals.stage} not in ('closed_won', 'closed_lost')`,
        "boolean",
      ),
      created_at: timeField("created_at", "Created at", deals.createdAt),
      won_at: timeField("won_at", "Won at", deals.wonAt),
      closed_at: timeField("closed_at", "Closed at", () => sql`coalesce(${deals.wonAt}, ${deals.lostAt})`),
    },
  },

  deal_stage_history: {
    key: "deal_stage_history",
    label: "Deal stage transitions",
    fact: dealStageHistory,
    tenantPredicate: (tenantId) => eq(dealStageHistory.tenantId, tenantId),
    joins: [
      { alias: "deal", table: deals, on: eq(dealStageHistory.dealId, deals.id) },
      { alias: "school", table: schools, on: eq(deals.schoolId, schools.id), via: "deal" },
    ],
    entityKeys: { deal: "deal_id" },
    fields: {
      deal_id: col("deal_id", "Deal id", dealStageHistory.dealId, "text", { filterable: false }),
      from_stage: dim("from_stage", "From stage", dealStageHistory.fromStage, "text"),
      to_stage: dim("to_stage", "To stage", dealStageHistory.toStage, "enum", { enumValues: DEAL_STAGES }),
      state: dim("state", "State", schools.state, "text", { join: "school" }),
      created_at: timeField("created_at", "Transitioned at", dealStageHistory.createdAt),
    },
  },

  deal_collections: {
    key: "deal_collections",
    label: "Collections",
    fact: dealCollections,
    tenantPredicate: (tenantId) => eq(dealCollections.tenantId, tenantId),
    joins: [{ alias: "deal", table: deals, on: eq(dealCollections.dealId, deals.id) }],
    entityKeys: { deal: "deal_id" },
    fields: {
      deal_id: col("deal_id", "Deal id", dealCollections.dealId, "text", { filterable: false }),
      amount_cents: col("amount_cents", "Amount", dealCollections.amountCents, "number"),
      method: dim("method", "Method", dealCollections.method, "enum", {
        enumValues: ["check", "ach", "card", "po", "other"],
      }),
      deal_stage: dim("deal_stage", "Deal stage", deals.stage, "enum", { join: "deal", enumValues: DEAL_STAGES }),
      // date column (not timestamptz) — already a local calendar value.
      collected_at: {
        ...timeField("collected_at", "Collected on", dealCollections.collectedAt),
        localCalendar: true,
      },
    },
  },

  ai_usage: {
    key: "ai_usage",
    label: "AI usage",
    fact: aiUsage,
    tenantPredicate: (tenantId) => eq(aiUsage.tenantId, tenantId),
    entityKeys: {},
    fields: {
      requests: col("requests", "Requests", aiUsage.requests, "number"),
      input_tokens: col("input_tokens", "Input tokens", aiUsage.inputTokens, "number"),
      output_tokens: col("output_tokens", "Output tokens", aiUsage.outputTokens, "number"),
      // text YYYY-MM-DD (UTC day) — already a calendar label.
      day: {
        key: "day",
        label: "Day",
        expr: aiUsage.day,
        type: "text",
        dimension: true,
        filterable: true,
        timeDimension: true,
        localCalendar: true,
      },
    },
  },
};

export function getDataSource(key: string): DataSourceDef | undefined {
  return DATA_SOURCES[key];
}

/** Field lookup that tolerates unknown keys (validation reports them). */
export function getField(source: DataSourceDef, key: string): FieldDef | undefined {
  return source.fields[key];
}

/** All joins needed to use the given field keys, in declaration order with
 * `via` prerequisites included. */
export function joinsForFields(source: DataSourceDef, fieldKeys: string[]): string[] {
  const needed = new Set<string>(source.requiredJoins ?? []);
  for (const key of fieldKeys) {
    const field = source.fields[key];
    if (field?.join) needed.add(field.join);
  }
  // Pull in `via` prerequisites until stable.
  let grew = true;
  while (grew) {
    grew = false;
    for (const join of source.joins ?? []) {
      if (needed.has(join.alias) && join.via && !needed.has(join.via)) {
        needed.add(join.via);
        grew = true;
      }
    }
  }
  return (source.joins ?? []).filter((j) => needed.has(j.alias)).map((j) => j.alias);
}
