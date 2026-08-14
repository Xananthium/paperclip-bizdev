import {
  pgTable,
  uuid,
  text,
  timestamp,
  jsonb,
  integer,
  boolean,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { tenants } from "./core";

export type JobType =
  | "discover_schools"
  /** Self-rescheduling daily league-feed sweep. `type` is a plain text
   * column, so a new member here needs no migration. */
  | "daily_discovery"
  | "crawl_site"
  | "detect_signals"
  | "discover_contacts"
  | "score_lead"
  | "build_summary"
  | "draft_email"
  | "send_email"
  | "track_followup"
  /** Self-rescheduling sweep that expires stale `protected_accounts` rows
   * (review-due timeouts, protection-window expiry). `type` is a plain text
   * column, so a new member here needs no migration. */
  | "protection_sweep"
  /** Self-rescheduling nightly rescore of accounts with event-sponsorship
   * links, so decay-through-event-date actually re-materializes into
   * leads.score. `type` is a plain text column, so a new member here needs
   * no migration. */
  | "event_rescore"
  /** Self-rescheduling nightly re-research sweep: re-runs the
   * crawl→detect→score chain (with a per-date runTag threaded through the
   * dedupe keys) for P3+ accounts whose cached pages have gone stale, so
   * evidence freshness — and the decay clock — reflect the live site. */
  | "refresh_research"
  /** Insights: self-rescheduling per-tenant daily rollup refresh (trailing
   * recompute + pipeline snapshot + export pruning). */
  | "insights_rollup"
  /** Insights: materialize one CSV export job (cursor-streamed → bytea). */
  | "insights_export"
  /** Insights: per-tenant scheduled report/dashboard delivery sweep. */
  | "insights_schedule_dispatch"
  /** Insights: per-tenant threshold-alert evaluation sweep. */
  | "insights_alert_sweep";

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    type: text("type").$type<JobType>().notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status", { enum: ["pending", "running", "done", "failed"] })
      .notNull()
      .default("pending"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    runAfter: timestamp("run_after", { withTimezone: true }).notNull().defaultNow(),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedBy: text("locked_by"),
    lastError: text("last_error"),
    dedupeKey: text("dedupe_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("jobs_claim_ix").on(t.status, t.runAfter),
    uniqueIndex("jobs_dedupe_ux").on(t.dedupeKey),
  ],
);

/** Observability for the AI layer: every Needle consultation, whether its
 * answer was used, and why not. */
export const needleDecisions = pgTable(
  "needle_decisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id").references(() => jobs.id),
    tenantId: uuid("tenant_id").references(() => tenants.id),
    adapterId: text("adapter_id").notNull().default("needle"),
    stateSummary: text("state_summary").notNull(),
    toolsOffered: jsonb("tools_offered").$type<string[]>().notNull().default([]),
    callsReturned: jsonb("calls_returned").$type<unknown[]>().notNull().default([]),
    reason: text("reason").notNull(),
    /** true = a returned call passed validation and was executed;
     * false = deterministic fallback was used instead. */
    accepted: boolean("accepted").notNull(),
    fallbackTool: text("fallback_tool"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("needle_decisions_created_ix").on(t.createdAt)],
);
