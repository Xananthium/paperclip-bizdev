import {
  pgTable,
  uuid,
  text,
  timestamp,
  jsonb,
  integer,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { tenants } from "./core";

export interface PackConfig {
  /** Hints used by discovery (league listing URLs, search terms). */
  discoveryHints?: { leagues?: { name: string; url: string }[]; searchTerms?: string[] };
  /** URL path fragments prioritized during crawling. */
  crawlPriorityPatterns?: string[];
}

/** An industry pack is DATA: signals, weights, templates for one vertical.
 * tenant_id null = global pack shared by all tenants. */
export const industryPacks = pgTable("industry_packs", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").references(() => tenants.id),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  version: integer("version").notNull().default(1),
  config: jsonb("config").$type<PackConfig>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export interface SignalPatterns {
  /** Case-insensitive substrings/phrases that count as a match. */
  keywords?: string[];
  /** Regexes (source strings, compiled with "i"). */
  regexes?: string[];
}

export const signalDefs = pgTable(
  "signal_defs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    packId: uuid("pack_id").notNull().references(() => industryPacks.id),
    key: text("key").notNull(),
    label: text("label").notNull(),
    patterns: jsonb("patterns").$type<SignalPatterns>().notNull().default({}),
    defaultWeight: integer("default_weight").notNull().default(0),
  },
  (t) => [uniqueIndex("signal_defs_pack_key_ux").on(t.packId, t.key)],
);

/** Per-tenant scoring overrides — the tunable IP. */
export const tenantWeights = pgTable(
  "tenant_weights",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    signalDefId: uuid("signal_def_id").notNull().references(() => signalDefs.id),
    weight: integer("weight").notNull(),
  },
  (t) => [uniqueIndex("tenant_weights_tenant_signal_ux").on(t.tenantId, t.signalDefId)],
);

export const emailTemplates = pgTable("email_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  packId: uuid("pack_id").references(() => industryPacks.id),
  tenantId: uuid("tenant_id").references(() => tenants.id),
  key: text("key").notNull(),
  /** Interchangeable wordings of the same email, so a hundred sends are not
   * a hundred copies of one string. Chosen per lead and stable — see
   * src/templates/variants.ts. Variant 0 is the original; a tenant that
   * writes its own overrides supplies its own variants and only those are
   * used, so customising one wording never silently mixes in ours. */
  variant: integer("variant").notNull().default(0),
  subjectTemplate: text("subject_template").notNull(),
  bodyTemplate: text("body_template").notNull(),
  requiredSlots: jsonb("required_slots").$type<string[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
