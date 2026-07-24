import { pgTable, uuid, text, integer, boolean, jsonb, timestamp, index } from "drizzle-orm/pg-core";
import { tenants, users } from "./core";
import { leads } from "./schools";

/** One row per scoring run on a lead — a full history, not a single mutable
 * snapshot, so the score can be explained and re-derived after the fact.
 * `breakdown` is a generic jsonb bag; a stable exported explanation-contract
 * interface is a later wave's job. */
export const scoreSnapshots = pgTable(
  "score_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    leadId: uuid("lead_id").notNull().references(() => leads.id),
    score: integer("score"),
    tier: text("tier"),
    eligible: boolean("eligible"),
    scoreVersion: text("score_version"),
    breakdown: jsonb("breakdown").$type<Record<string, unknown>>(),
    calculatedAt: timestamp("calculated_at", { withTimezone: true }).defaultNow(),
  },
  (t) => [index("score_snapshots_lead_calculated_ix").on(t.leadId, t.calculatedAt)],
);

export type ScoreFeedbackVerdict =
  | "useful"
  | "wrong_account"
  | "wrong_timing"
  | "bad_evidence"
  | "duplicate";

/** Human-in-the-loop feedback on a lead's scoring, used to tune future
 * scoring versions. */
export const scoreFeedback = pgTable(
  "score_feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    leadId: uuid("lead_id").notNull().references(() => leads.id),
    userId: uuid("user_id").notNull().references(() => users.id),
    verdict: text("verdict", {
      enum: ["useful", "wrong_account", "wrong_timing", "bad_evidence", "duplicate"],
    }).notNull(),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("score_feedback_lead_ix").on(t.leadId)],
);
