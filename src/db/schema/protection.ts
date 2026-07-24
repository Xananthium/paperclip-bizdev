import { pgTable, uuid, text, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { tenants, users } from "./core";
import { schools } from "./schools";

export type ProtectedAccountStatus = "pending_review" | "accepted" | "rejected" | "expired";

/** A rep's claim on a school for a protection window, pending manager
 * review. Only one ACTIVE claim (pending_review or accepted) may exist per
 * (tenant, school) at a time — rejected/expired rows are historical and do
 * not block a fresh registration, hence the partial unique index below. */
export const protectedAccounts = pgTable(
  "protected_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    schoolId: uuid("school_id").notNull().references(() => schools.id),
    protectedByUserId: uuid("protected_by_user_id").notNull().references(() => users.id),
    status: text("status", {
      enum: ["pending_review", "accepted", "rejected", "expired"],
    })
      .notNull()
      .default("pending_review"),
    registeredAt: timestamp("registered_at", { withTimezone: true }).notNull().defaultNow(),
    reviewDueAt: timestamp("review_due_at", { withTimezone: true }).notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decidedByUserId: uuid("decided_by_user_id").references(() => users.id),
    rejectReason: text("reject_reason"),
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true }),
    protectionExpiresAt: timestamp("protection_expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("protected_accounts_tenant_school_active_ux")
      .on(t.tenantId, t.schoolId)
      .where(sql`${t.status} in ('pending_review','accepted')`),
    index("protected_accounts_tenant_review_due_ix").on(t.tenantId, t.reviewDueAt),
    index("protected_accounts_tenant_expires_ix").on(t.tenantId, t.protectionExpiresAt),
  ],
);
