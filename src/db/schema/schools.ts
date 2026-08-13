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
import { and, gt, isNull, or } from "drizzle-orm";
import { tenants, users } from "./core";
import { signalDefs } from "./packs";
import type { Explanation } from "@/scoring/spec";

/** What kind of account this is. Exported so the scoring engine, the API
 * validators and the crawler stop repeating the union — a fourth member was
 * added and the copies did not move with it. */
export type AccountType = "high_school" | "college" | "library" | "company";

export const ACCOUNT_TYPES: AccountType[] = ["high_school", "college", "library", "company"];

export const schools = pgTable(
  "schools",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    name: text("name").notNull(),
    /** `company` is a SPONSOR account — a brand, dealership or venue that
     * backs a race event. It runs through the same crawl → contacts →
     * score → draft pipeline as a school, because the work is identical;
     * only the titles worth finding and the pitch differ. The column is a
     * drizzle-side enum (plain text in Postgres), so widening it needs no
     * migration — but every other place that repeats the union does need
     * widening, which is why `AccountType` below is exported. */
    type: text("type", { enum: ["high_school", "college", "library", "company"] }).notNull(),
    city: text("city"),
    state: text("state"),
    /** ISO3166-1 alpha-2 ("US", "DE"). NULL on legacy rows = US — the same
     * assumption isInTerritoryV2 makes, so old data needs no backfill. */
    country: text("country"),
    websiteUrl: text("website_url"),
    /** The athletics department's site, which for most colleges is a
     * SEPARATE domain (emich.edu → emueagles.com). That is where the coach
     * contacts live, and often the only reachable surface when the school's
     * own domain blocks us. Discovered from the school's own outbound links,
     * or pasted by a human on the Needs-research worklist. */
    athleticsUrl: text("athletics_url"),
    ncesId: text("nces_id"),
    /* --- campus hierarchy ---
     *
     * OPEID is the federal Office of Postsecondary Education ID; its last
     * two digits are the branch number (`00` = main, `01`+ = a branch
     * reporting under it). Measured over 193 tenant schools it identified
     * every Kent State regional and excluded the main campus with no false
     * positives — where name matching produced 26, because "at"/hyphen
     * conventions differ per system.
     *
     * `isBranch` is stored rather than derived so a hand-corrected campus
     * stays corrected, and so the pipeline does not re-parse a CSV to answer
     * a question it asks on every draft. */
    opeid: text("opeid"),
    isBranch: boolean("is_branch").notNull().default(false),
    parentSchoolId: uuid("parent_school_id"),
    /** "feed" = league-roster feed discovery (see @/discovery/feeds).
     * "search" is reserved but unused — no search vendor is wired up. */
    source: text("source", {
      enum: ["csv", "nces", "league", "feed", "search", "manual"],
    })
      .notNull()
      .default("manual"),
    crawlStatus: text("crawl_status", {
      enum: ["pending", "crawling", "crawled", "blocked", "unreachable", "exhausted"],
    })
      .notNull()
      .default("pending"),
    /* --- disqualification ---
     *
     * Deliberately SEPARATE from crawlStatus, which answers "could we read
     * their site?". Disqualification answers "should we ever sell to them?"
     * — a different question with a different lifetime. Lincoln Christian
     * ceased operations in 2024: no crawl outcome expresses that, and
     * without somewhere to record it the account sits on the research
     * worklist forever looking like unfinished work.
     *
     * Nullable rather than a boolean so the row carries WHEN and WHY, and
     * clearing it is a real un-disqualify rather than a lost fact. */
    disqualifiedAt: timestamp("disqualified_at", { withTimezone: true }),
    disqualifiedReason: text("disqualified_reason", {
      enum: [
        "closed",
        "no_program",
        "not_a_fit",
        "out_of_territory",
        "do_not_contact",
        "duplicate",
        "other",
      ],
    }),
    disqualifiedNote: text("disqualified_note"),
    disqualifiedByUserId: uuid("disqualified_by_user_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("schools_tenant_ix").on(t.tenantId),
    index("schools_tenant_disqualified_ix").on(t.tenantId, t.disqualifiedAt),
  ],
);

/** Reasons a school is not a prospect, with the copy the UI shows. Ordered
 * most-final first: a closed institution can never come back, "not a fit"
 * might. */
export const DISQUALIFY_REASONS = [
  { value: "closed", label: "Closed / no longer operating" },
  { value: "no_program", label: "No athletics or esports program" },
  { value: "not_a_fit", label: "Not a fit for the offer" },
  { value: "out_of_territory", label: "Outside our territory" },
  { value: "do_not_contact", label: "Asked not to be contacted" },
  { value: "duplicate", label: "Duplicate of another account" },
  { value: "other", label: "Other" },
] as const;

export type DisqualifyReason = (typeof DISQUALIFY_REASONS)[number]["value"];

/** One row per enrichment tactic tried against a school.
 *
 * Replaces carrying `tried` in the job payload. The payload version had two
 * failures: it vanished when a job was dropped, and the retry dedupe key
 * (`discover_contacts:<schoolId>:<n>`) collides with the GLOBALLY unique
 * jobs_dedupe_ux, so round N for a school could be enqueued exactly once
 * ever — a second pipeline run over the same school silently did nothing.
 *
 * Scoping attempts to a `runId` fixes that, and the rows double as the
 * evidence the Needs-research worklist shows a human: "we tried the staff
 * directory, athletics and the sitemap, and found nothing" is a very
 * different message from silence. */
export const enrichmentAttempts = pgTable(
  "enrichment_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    schoolId: uuid("school_id").notNull().references(() => schools.id),
    /** Tactic name, matching an EnrichmentToolName. Plain text: tactics come
     * and go and this is a log, not a constraint. */
    tactic: text("tactic").notNull(),
    /** Groups the attempts of one pipeline run so a later run starts clean. */
    runId: text("run_id").notNull(),
    outcome: text("outcome", { enum: ["found", "empty", "skipped", "error"] }).notNull(),
    contactsFound: integer("contacts_found").notNull().default(0),
    /** Which host the tactic actually hit — the athletics domain, usually. */
    detail: text("detail"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("enrichment_attempts_school_run_ix").on(t.schoolId, t.runId),
    index("enrichment_attempts_tenant_ix").on(t.tenantId),
  ],
);

/** Per-domain politeness state, shared across tenants (a domain is a domain). */
export const domains = pgTable("domains", {
  domain: text("domain").primaryKey(),
  robotsTxt: text("robots_txt"),
  robotsFetchedAt: timestamp("robots_fetched_at", { withTimezone: true }),
  crawlDelayMs: integer("crawl_delay_ms").notNull().default(2000),
  lastFetchAt: timestamp("last_fetch_at", { withTimezone: true }),
  blocked: boolean("blocked").notNull().default(false),
});

export interface PageLink {
  url: string;
  label: string;
}

export interface PageMailto {
  email: string;
  context: string;
}

/** Crawl cache — fetched page text, 30-day TTL enforced at read time. */
export const pages = pgTable(
  "pages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    domain: text("domain").notNull(),
    url: text("url").notNull(),
    urlHash: text("url_hash").notNull().unique(),
    statusCode: integer("status_code"),
    title: text("title"),
    textContent: text("text_content"),
    /** Extracted links/mailtos, persisted so a cache hit returns the same
     * shape as a fresh fetch. Deliberately nullable with NO default: rows
     * written before these columns existed have NULL here, which fetch.ts
     * treats as a cache MISS so the page re-fetches and backfills. Every
     * write from fetch.ts stores an array (possibly empty), so NULL means
     * "legacy row", never "page genuinely had no links". */
    links: jsonb("links").$type<PageLink[]>(),
    mailtos: jsonb("mailtos").$type<PageMailto[]>(),
    /** schema.org JSON-LD blocks. Deliberately NOT part of the legacy-row
     * rule above: unlike links/mailtos, a missing value here costs nothing
     * on a school crawl, and forcing a cache miss on it would re-fetch every
     * page already cached. Callers that need it (event capture) ask for a
     * fresh fetch with `maxAgeMs: 0`. */
    jsonLd: jsonb("json_ld").$type<unknown[]>(),
    /** Head + transport facts (meta generator, asset/iframe hosts, final URL
     * after redirects, server headers, fetch timing). jsonLd-style nullable:
     * NULL = "not captured" on legacy rows, never a cache miss — meta-scoped
     * signal detection simply sees nothing until the page is re-fetched. */
    meta: jsonb("meta").$type<PageMetaFacts>(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("pages_domain_ix").on(t.domain)],
);

export interface PageMetaFacts {
  generator?: string | null;
  metaTags?: { name: string; content: string }[];
  assetHosts?: string[];
  iframeHosts?: string[];
  finalUrl?: string;
  server?: string | null;
  poweredBy?: string | null;
  fetchMs?: number;
}

/** Explainable evidence: one row per signal match on a school. */
export const signals = pgTable(
  "signals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id").notNull().references(() => schools.id),
    signalDefId: uuid("signal_def_id").notNull().references(() => signalDefs.id),
    matchedText: text("matched_text").notNull(),
    sourceUrl: text("source_url").notNull(),
    detectedAt: timestamp("detected_at", { withTimezone: true }).notNull().defaultNow(),
    /** Human veto (the bad_evidence feedback made precise): an invalidated
     * signal is excluded from scoring AND from REACH evidence, and the row
     * is kept (not deleted) so re-detection can't resurrect it via the
     * unique index. */
    invalidatedAt: timestamp("invalidated_at", { withTimezone: true }),
    /** Evidence provenance (blueprint §6.3): what kind of statement this is.
     * Crawler-detected signals are `fact` (observed on the live site);
     * inbound-form claims are `reported_claim` (the submitter said so — never
     * upgraded to fact without verification); `inference` is a derived
     * hypothesis; `unknown` is a placeholder awaiting classification. */
    evidenceType: text("evidence_type", {
      enum: ["fact", "reported_claim", "inference", "unknown"],
    })
      .notNull()
      .default("fact"),
    /** Hard expiry: past this instant the evidence is invisible to scoring,
     * summaries, and drafts (same consumers that honor invalidatedAt) until
     * re-verified by a fresh crawl. Null = ages by decay only. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (t) => [
    index("signals_school_ix").on(t.schoolId),
    uniqueIndex("signals_school_def_url_ux").on(t.schoolId, t.signalDefId, t.sourceUrl),
  ],
);

/** The ONE visibility rule for evidence: not human-vetoed AND not past its
 * hard expiry. Every consumer (scoring, summaries, REACH, previews, batch
 * composer, insights) must use this instead of a bare invalidatedAt check so
 * score and drafts can never disagree about what evidence exists. */
export function signalVisible(now: Date = new Date()) {
  return and(
    isNull(signals.invalidatedAt),
    or(isNull(signals.expiresAt), gt(signals.expiresAt, now)),
  );
}

export const contacts = pgTable(
  "contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    schoolId: uuid("school_id").notNull().references(() => schools.id),
    name: text("name"),
    title: text("title"),
    email: text("email"),
    /** "found" = scraped verbatim from the school site; "inferred" = pattern
     * guess — inferred contacts are BLOCKED from the send path. */
    emailConfidence: text("email_confidence", { enum: ["found", "inferred"] }),
    phone: text("phone"),
    department: text("department"),
    /** Buyer persona (personas table). No FK reference on purpose — the
     * personas schema imports would cycle; the persona DELETE route nulls
     * these manually. NULL = unmatched; automation only ever fills NULL. */
    personaId: uuid("persona_id"),
    sourceUrl: text("source_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("contacts_school_ix").on(t.schoolId)],
);

export type LeadStage =
  | "new"
  | "crawled"
  | "qualified"
  | "contacts_found"
  | "drafted"
  | "approved"
  | "sent"
  | "replied"
  | "won"
  | "lost";

export interface ScoreBreakdownEntry {
  signalKey: string;
  label: string;
  weight: number;
  matchedText: string;
  sourceUrl: string;
}

export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    schoolId: uuid("school_id").notNull().references(() => schools.id),
    score: integer("score").notNull().default(0),
    /** Legacy rows (scored before the Wave 3 explainable engine) are still a
     * flat ScoreBreakdownEntry[] array in the DB; rows scored under the new
     * engine store the structured Explanation object. See
     * @/scoring/breakdown-compat for shape-safe helpers. */
    scoreBreakdown: jsonb("score_breakdown")
      .$type<ScoreBreakdownEntry[] | Explanation>()
      .notNull()
      .default([]),
    stage: text("stage")
      .$type<LeadStage>()
      .notNull()
      .default("new"),
    summary: text("summary"),
    nextActionAt: timestamp("next_action_at", { withTimezone: true }),
    ownerUserId: uuid("owner_user_id").references(() => users.id),
    /** Which scoring model version produced the current score/breakdown.
     * Nullable: rows scored before versioning existed have no tag. */
    scoreVersion: text("score_version"),
    /** Human-facing bucket derived from score (e.g. "hot", "warm", "cold").
     * Nullable until the scoring engine assigns one. */
    scoreTier: text("score_tier"),
    /** Whether this lead currently qualifies for outreach under the active
     * eligibility rules (e.g. territory, protection). Defaults true so
     * existing rows keep flowing through the pipeline unchanged. */
    eligible: boolean("eligible").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("leads_tenant_ix").on(t.tenantId),
    uniqueIndex("leads_tenant_school_ux").on(t.tenantId, t.schoolId),
  ],
);

export const notes = pgTable(
  "notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    leadId: uuid("lead_id").notNull().references(() => leads.id),
    userId: uuid("user_id").references(() => users.id),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("notes_lead_ix").on(t.leadId)],
);
