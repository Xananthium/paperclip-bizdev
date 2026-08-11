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
  /** Hints used by discovery (league listing URLs, search terms; OSM
   * category selectors switch the autonomous hunt from the college
   * directory to the map — see src/discovery/overpass.ts). */
  discoveryHints?: {
    leagues?: { name: string; url: string }[];
    searchTerms?: string[];
    /** "key=value" Overpass selectors ("craft=jeweller"). Non-empty =
     * this pack hunts businesses on the map instead of IPEDS colleges. */
    osmCategories?: string[];
    /** Fallback territory (canonical grammar, e.g. "US-PA") when the
     * tenant has no territoryCodes/territoryStates configured. */
    defaultStates?: string[];
  };
  /** URL path fragments prioritized during crawling. */
  crawlPriorityPatterns?: string[];
  /** What one account is called in the UI ("Client", "Merchant"). Absent =
   * "School" — the education verticals keep their exact wording. */
  accountNoun?: string;
  /** Account types offered when adding an account, first entry = default.
   * Values must be members of ACCOUNT_TYPES. Absent = the education pair. */
  accountTypes?: { value: string; label: string }[];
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

export type SignalMatchScope = "text" | "links" | "jsonld" | "meta" | "title";

export interface SignalPatterns {
  /** Case-insensitive substrings/phrases that count as a match. */
  keywords?: string[];
  /** Regexes (source strings, compiled with "i"). May contain the
   * `{{PAST_YEARS:n}}` token, expanded at match time to an alternation of
   * years 2010..(currentYear - n) so stale-content patterns age correctly. */
  regexes?: string[];
  /** Which corpora the patterns run against. Absent = ["text"] — exactly the
   * historical behavior, so packs that never opt in are untouched.
   * "links" = href+label lines; "jsonld" = serialized schema.org blocks;
   * "meta" = fact lines (generator=…, assethost=…, final_url=…,
   * fetch_ms_bucket=…); "title" = the page title. */
  scope?: SignalMatchScope[];
  /** Absence detection: the signal fires when NO crawled page matches these
   * patterns AND at least 3 pages were crawled (a thin crawl proves
   * nothing). Evidence lands on the account's own URL. Opt-in; packs that
   * don't declare it never run the absence pass. */
  absence?: { keywords?: string[]; regexes?: string[]; scope?: SignalMatchScope[] };
}

/** Demand bucket a signal contributes to — mirrors DemandBucket in
 * @/scoring/spec. Nullable on signal_defs: when null, scoring falls back to the
 * hardcoded SIGNAL_KEY_TO_CODE→catalog lookup (keeps existing packs
 * identical). When set (custom customer packs), the pack's own weight/bucket/
 * halfLife drive demand scoring directly. */
export type SignalBucket = "FIRST_PARTY_DEMAND" | "PUBLIC_TRIGGER" | "LICENSED_ACCOUNT_INTENT";

export const signalDefs = pgTable(
  "signal_defs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    packId: uuid("pack_id").notNull().references(() => industryPacks.id),
    key: text("key").notNull(),
    label: text("label").notNull(),
    patterns: jsonb("patterns").$type<SignalPatterns>().notNull().default({}),
    defaultWeight: integer("default_weight").notNull().default(0),
    /** Pack-driven scoring (null = fall back to the hardcoded catalog). */
    bucket: text("bucket").$type<SignalBucket>(),
    halfLifeDays: integer("half_life_days"),
    /** Whether this signal evidences FIT readiness. */
    readiness: text("readiness").$type<"full" | "partial">(),
    /** Pack-authored observation sentence for outreach drafts. Either a full
     * sentence containing {{client_name}}, or a fragment composed into
     * "I came across X and noticed <fragment>." Beats the raw-label fallback
     * ("noticed opening a new warehouse"). */
    evidencePhrase: text("evidence_phrase"),
    /** 2-3 interchangeable wordings of the SAME observation (anti-mail-merge:
     * two neighbours comparing notes must not see identical sentences).
     * Every variant must assert exactly the same facts — evidence phrases
     * are not product claims and are not truth-gated. Falls back to the
     * singular evidencePhrase when absent. */
    evidencePhrases: jsonb("evidence_phrases").$type<string[]>(),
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
