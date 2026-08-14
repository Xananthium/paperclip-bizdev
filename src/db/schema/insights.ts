/** Insights configuration tables: saved reports (immutable versions),
 * dashboards (immutable versions, widgets inside the layout jsonb so a
 * version is atomic), schedules, alerts, and export jobs.
 *
 * Report/dashboard *versions* are append-only by convention: no code path
 * updates them — editing creates a new version and moves the definition's
 * current_version_id pointer. That is what makes "what did this report mean
 * in July" answerable. */
import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  jsonb,
  boolean,
  index,
  uniqueIndex,
  numeric,
  customType,
} from "drizzle-orm/pg-core";
import { tenants, users } from "./core";
// Relative import (not the @ alias) so drizzle-kit's loader resolves it.
import type { ReportSpec } from "../../insights/spec";

/** No bytea helper ships with drizzle — 5-line custom type. Buffers only. */
const bytea = customType<{ data: Buffer; notNull: false }>({
  dataType() {
    return "bytea";
  },
});

export interface DashboardWidget {
  id: string;
  /** Saved report to render (must belong to the same tenant). */
  reportId: string;
  /** Pinned report version id; null = track the report's current version. */
  reportVersionId: string | null;
  viz: "stat" | "line" | "bar" | "stacked_bar" | "funnel" | "donut" | "table";
  title?: string;
  /** 12-column grid geometry. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DashboardLayout {
  widgets: DashboardWidget[];
}

export const reportDefinitions = pgTable(
  "report_definitions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    name: text("name").notNull(),
    description: text("description"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id),
    /** Points at report_versions — maintained in app code (the circular FK
     * is not worth the migration gymnastics). */
    currentVersionId: uuid("current_version_id"),
    /** Nullable timestamp over boolean, matching schools.disqualified_at. */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("report_definitions_tenant_ix").on(t.tenantId)],
);

export const reportVersions = pgTable(
  "report_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reportId: uuid("report_id").notNull().references(() => reportDefinitions.id),
    version: integer("version").notNull(),
    /** The frozen, normalized spec. Immutable once written. */
    spec: jsonb("spec").$type<ReportSpec>().notNull(),
    specSchemaVersion: integer("spec_schema_version").notNull().default(1),
    /** Catalog versions at save time — provenance, not executable code. */
    metricVersions: jsonb("metric_versions").$type<Record<string, number>>().notNull().default({}),
    createdByUserId: uuid("created_by_user_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("report_versions_report_version_ux").on(t.reportId, t.version)],
);

export const dashboards = pgTable(
  "dashboards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    name: text("name").notNull(),
    description: text("description"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id),
    currentVersionId: uuid("current_version_id"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("dashboards_tenant_ix").on(t.tenantId)],
);

export const dashboardVersions = pgTable(
  "dashboard_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dashboardId: uuid("dashboard_id").notNull().references(() => dashboards.id),
    version: integer("version").notNull(),
    layout: jsonb("layout").$type<DashboardLayout>().notNull(),
    createdByUserId: uuid("created_by_user_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("dashboard_versions_dash_version_ux").on(t.dashboardId, t.version)],
);

export const insightSchedules = pgTable(
  "insight_schedules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    targetKind: text("target_kind", { enum: ["report", "dashboard"] }).notNull(),
    targetId: uuid("target_id").notNull(),
    cadence: text("cadence", { enum: ["daily", "weekly", "monthly"] }).notNull(),
    /** Local wall-clock hour of delivery. */
    hourLocal: integer("hour_local").notNull().default(8),
    /** ISO weekday 1(Mon)–7(Sun); weekly cadence only. */
    weekday: integer("weekday"),
    /** 1–28; monthly cadence only. */
    dayOfMonth: integer("day_of_month"),
    /** Null = tenant timezone at run time. */
    timezone: text("timezone"),
    /** Validated ⊆ member emails at write time. */
    recipients: jsonb("recipients").$type<string[]>().notNull().default([]),
    format: text("format", { enum: ["csv", "summary"] }).notNull().default("csv"),
    enabled: boolean("enabled").notNull().default(true),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }).notNull(),
    createdByUserId: uuid("created_by_user_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("insight_schedules_tenant_ix").on(t.tenantId),
    index("insight_schedules_due_ix").on(t.enabled, t.nextRunAt),
  ],
);

export const insightAlerts = pgTable(
  "insight_alerts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    name: text("name").notNull(),
    /** Must be alertable (passive metrics rejected at write AND sweep). */
    metricKey: text("metric_key").notNull(),
    /** Constrained single-value spec (one measure, no dims). */
    spec: jsonb("spec").$type<ReportSpec>().notNull(),
    comparator: text("comparator", { enum: ["gte", "lte"] }).notNull(),
    /** Threshold in the metric's native unit (rates are 0–1). */
    threshold: numeric("threshold", { precision: 18, scale: 6 }).notNull(),
    cooldownHours: integer("cooldown_hours").notNull().default(24),
    enabled: boolean("enabled").notNull().default(true),
    lastEvaluatedAt: timestamp("last_evaluated_at", { withTimezone: true }),
    lastTriggeredAt: timestamp("last_triggered_at", { withTimezone: true }),
    lastValue: numeric("last_value", { precision: 18, scale: 6 }),
    notifyEmails: jsonb("notify_emails").$type<string[]>().notNull().default([]),
    createdByUserId: uuid("created_by_user_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("insight_alerts_tenant_ix").on(t.tenantId)],
);

/* ------------------------------------------------------------------ *
 * Daily rollups — the ai_usage (tenant_id, day) pattern, with `day` as the
 * TENANT-LOCAL calendar date and the timezone recorded. The insights_rollup
 * chain recomputes the trailing 35 days idempotently every night, so late
 * replies/opens and timezone changes self-heal. These tables are also the
 * ONLY place snapshot metrics (pipeline value, funnel counts) get history —
 * a live query cannot reconstruct the past.
 * ------------------------------------------------------------------ */

export const insightsEmailDaily = pgTable(
  "insights_email_daily",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    /** Tenant-local calendar day, YYYY-MM-DD. */
    day: text("day").notNull(),
    timezone: text("timezone").notNull(),
    sends: integer("sends").notNull().default(0),
    firstTouches: integer("first_touches").notNull().default(0),
    uniqueContacts: integer("unique_contacts").notNull().default(0),
    uniqueAccounts: integer("unique_accounts").notNull().default(0),
    /** Send-day cohort outcomes (recomputed nightly so late events land). */
    opens: integer("opens").notNull().default(0),
    replies: integer("replies").notNull().default(0),
    positiveReplies: integer("positive_replies").notNull().default(0),
    optOuts: integer("opt_outs").notNull().default(0),
    /** Event-day counts from email_events / suppressions. */
    bounces: integer("bounces").notNull().default(0),
    suppressionAdds: integer("suppression_adds").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("insights_email_daily_tenant_day_ux").on(t.tenantId, t.day)],
);

export const insightsPipelineDaily = pgTable(
  "insights_pipeline_daily",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    day: text("day").notNull(),
    timezone: text("timezone").notNull(),
    stage: text("stage").notNull(),
    openCount: integer("open_count").notNull().default(0),
    openValueCents: integer("open_value_cents").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("insights_pipeline_daily_tenant_day_stage_ux").on(t.tenantId, t.day, t.stage)],
);

export const insightsFunnelDaily = pgTable(
  "insights_funnel_daily",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    day: text("day").notNull(),
    timezone: text("timezone").notNull(),
    leadCount: integer("lead_count").notNull().default(0),
    qualifiedLeads: integer("qualified_leads").notNull().default(0),
    eligibleLeads: integer("eligible_leads").notNull().default(0),
    /** Mean score across all leads that day, 2-decimal fixed. */
    avgScore: numeric("avg_score", { precision: 8, scale: 2 }),
    activeAccounts: integer("active_accounts").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("insights_funnel_daily_tenant_day_ux").on(t.tenantId, t.day)],
);

export const insightExportJobs = pgTable(
  "insight_export_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    /** Nullable: ad-hoc exports carry only the spec snapshot. */
    reportId: uuid("report_id").references(() => reportDefinitions.id),
    spec: jsonb("spec").$type<ReportSpec>().notNull(),
    status: text("status", { enum: ["pending", "running", "done", "failed"] })
      .notNull()
      .default("pending"),
    error: text("error"),
    rowCount: integer("row_count"),
    byteSize: integer("byte_size"),
    /** CSV payload in-row (2-container compose has no shared volume /
     * object store); pruned after expiry by the rollup chain. */
    csvBytes: bytea("csv_bytes"),
    requestedByUserId: uuid("requested_by_user_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (t) => [index("insight_export_jobs_tenant_created_ix").on(t.tenantId, t.createdAt)],
);
