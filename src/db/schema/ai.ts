import { pgTable, uuid, text, integer, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { tenants } from "./core";

/** Per-tenant, per-day AI call meter. One row per (tenant, UTC day), upserted
 * on every generateText call. This is what makes a request budget and the
 * long-promised `aiSpendCapUsd` enforceable — the settings page stored a cap
 * for months with the honest caveat that nothing metered against it; now the
 * drafting call site refuses before the request when the day's budget is
 * spent (see src/adapters/ai/tenant.ts). */
export const aiUsage = pgTable(
  "ai_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    /** UTC calendar day, YYYY-MM-DD. */
    day: text("day").notNull(),
    requests: integer("requests").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("ai_usage_tenant_day_ux").on(t.tenantId, t.day)],
);
