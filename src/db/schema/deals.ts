import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  jsonb,
  date,
  index,
} from "drizzle-orm/pg-core";
import { tenants, users } from "./core";
import { schools, leads, contacts } from "./schools";

export type DealStage =
  | "target"
  | "qualified"
  | "discovery"
  | "stakeholder_map"
  | "program_design"
  | "budget_procurement"
  | "proposal_pilot"
  | "contract_review"
  | "closed_won"
  | "closed_lost";

export type DealAmountConfidence = "estimated" | "quoted" | "committed";

export type DealLossReason =
  | "no_budget"
  | "lost_to_competitor"
  | "no_decision"
  | "timing"
  | "disqualified"
  | "other";

export const deals = pgTable(
  "deals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    schoolId: uuid("school_id").notNull().references(() => schools.id),
    leadId: uuid("lead_id").references(() => leads.id),
    /** The rep who owns this deal. */
    ownerUserId: uuid("owner_user_id").references(() => users.id),
    name: text("name").notNull(),
    stage: text("stage", {
      enum: [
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
      ],
    })
      .notNull()
      .default("target"),
    dealValueCents: integer("deal_value_cents").notNull().default(0),
    amountConfidence: text("amount_confidence", {
      enum: ["estimated", "quoted", "committed"],
    }).default("estimated"),
    /* --- quote governance (blueprint §4) — all nullable/opt-in --- */
    /** Pack version the quoted prices came from. A quote whose version no
     * longer matches the current pack cannot render (stale price card). */
    quotePriceCardVersion: integer("quote_price_card_version"),
    /** Included/excluded scope, third-party costs + payer, ownership/export
     * + renewal/support + data-processing boundaries — the §4 checklist. */
    quoteBoundaries: jsonb("quote_boundaries").$type<Record<string, unknown>>(),
    quoteExpiresAt: timestamp("quote_expires_at", { withTimezone: true }),
    quoteApprovedByUserId: uuid("quote_approved_by_user_id"),
    quoteApprovedAt: timestamp("quote_approved_at", { withTimezone: true }),
    /** Evidence for AND against fit, captured at close (blueprint
     * acceptance test 11): { for: string[], against: string[] }. */
    fitEvidence: jsonb("fit_evidence").$type<{ for?: string[]; against?: string[] }>(),
    expectedCloseDate: date("expected_close_date"),
    wonAt: timestamp("won_at", { withTimezone: true }),
    lostAt: timestamp("lost_at", { withTimezone: true }),
    lossReason: text("loss_reason", {
      enum: [
        "no_budget",
        "lost_to_competitor",
        "no_decision",
        "timing",
        "disqualified",
        "other",
      ],
    }),
    source: text("source"),
    primaryContactId: uuid("primary_contact_id").references(() => contacts.id),
    nextStep: text("next_step"),
    nextStepDueAt: timestamp("next_step_due_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("deals_tenant_ix").on(t.tenantId),
    index("deals_tenant_stage_ix").on(t.tenantId, t.stage),
    index("deals_owner_ix").on(t.ownerUserId),
  ],
);

/** Append-only audit trail of every stage transition, for pipeline velocity
 * reporting and dispute resolution. */
export const dealStageHistory = pgTable(
  "deal_stage_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    dealId: uuid("deal_id").notNull().references(() => deals.id),
    fromStage: text("from_stage"),
    toStage: text("to_stage").notNull(),
    changedByUserId: uuid("changed_by_user_id").references(() => users.id),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("deal_stage_history_deal_created_ix").on(t.dealId, t.createdAt),
    // Insights ranges stage transitions by (tenant, created_at).
    index("deal_stage_history_tenant_created_ix").on(t.tenantId, t.createdAt),
  ],
);

/** One row per payment collected against a deal. `amountCents` is already
 * NET of tax/shipping/passthrough — the excluded* columns are informational
 * only and never feed commission math (see src/deals/commission.ts). */
export const dealCollections = pgTable(
  "deal_collections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    dealId: uuid("deal_id").notNull().references(() => deals.id),
    amountCents: integer("amount_cents").notNull(),
    excludedTaxCents: integer("excluded_tax_cents").notNull().default(0),
    excludedShippingCents: integer("excluded_shipping_cents").notNull().default(0),
    excludedPassthroughCents: integer("excluded_passthrough_cents").notNull().default(0),
    collectedAt: date("collected_at").notNull(),
    method: text("method", { enum: ["check", "ach", "card", "po", "other"] }),
    reference: text("reference"),
    /** Commission rate (bps) locked in at the time this collection was
     * recorded, so a later tenant-settings change never retroactively
     * alters commission already earned on this payment. */
    commissionRateSnapshotBps: integer("commission_rate_snapshot_bps"),
    commissionPaidCents: integer("commission_paid_cents").notNull().default(0),
    commissionPaidAt: date("commission_paid_at"),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("deal_collections_tenant_deal_ix").on(t.tenantId, t.dealId),
    index("deal_collections_deal_collected_ix").on(t.dealId, t.collectedAt),
  ],
);
