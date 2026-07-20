import {
  pgTable,
  uuid,
  text,
  timestamp,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { tenants } from "./core";

export type EvaluationVerdict = "qualified" | "rejected" | "unreachable" | "pending";

export type DiscoverySourceEngine = "nces" | "feed" | "manual" | "csv";

/** The permanent seen-registry: one row per institution we have ever looked
 * at, kept FOREVER. Distinct from the `pages` table, which is a 30-day TTL
 * cache of page CONTENT — this records the JUDGMENT and never expires.
 *
 * The rejects are the point. A daily league-roster sweep re-encounters the
 * same seminaries and cosmetology schools every run; without a durable
 * record each one costs a fresh search + crawl every single day. */
export const evaluatedSources = pgTable(
  "evaluated_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    /** IPEDS UNITID when the institution matched the federal directory.
     * Nullable: league rosters routinely list clubs whose school has no
     * IPEDS match (foreign schools, satellite campuses, typo'd names). */
    ncesId: text("nces_id"),
    /** normalizeInstitutionName(name) — see @/discovery/registry. Always
     * present, so it (with state) is the identity of last resort. */
    nameKey: text("name_key").notNull(),
    /** Original name as encountered, kept for debugging/attribution. */
    rawName: text("raw_name").notNull(),
    state: text("state").notNull(),
    verdict: text("verdict").$type<EvaluationVerdict>().notNull().default("pending"),
    /** Why — "cosmetology school", "no program yet", "404 on 3 attempts". */
    reason: text("reason"),
    sourceEngine: text("source_engine").$type<DiscoverySourceEngine>().notNull(),
    /** NULL = never recheck (a beauty school will not grow an esports team).
     * Set to a future date for verdicts that are about TIMING rather than
     * fitness — "no program yet" deserves another look in ~12 months. */
    recheckAfter: timestamp("recheck_after", { withTimezone: true }),
    evaluatedAt: timestamp("evaluated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    /* Uniqueness with a nullable ncesId needs TWO indexes, because Postgres
     * treats NULLs as distinct — a plain unique on (tenant_id, nces_id)
     * would happily accept a thousand unmatched rows.
     *
     * 1. (tenant_id, name_key, state) — UNCONDITIONAL. name_key is always
     *    present, so this is the guarantee that actually holds for every
     *    row, matched or not. It also makes the "promotion" case work: a
     *    roster entry first recorded with nces_id NULL, later re-seen with
     *    an IPEDS match, lands on the SAME row and fills nces_id in rather
     *    than forking into a duplicate.
     * 2. (tenant_id, nces_id) WHERE nces_id IS NOT NULL — partial, so the
     *    NULLs are excluded rather than counted as distinct values. Catches
     *    one institution arriving under two spellings ("Texas A&M" vs
     *    "Texas A and M University") that normalize to different keys.
     *
     * Known trade-off of (1): two genuinely separate campuses sharing a
     * normalized name within one state (e.g. a chain trade school with
     * Austin and San Antonio branches) collapse to a single row. For a
     * "have we already spent crawl budget here" ledger that is an
     * acceptable over-merge; the alternative — no unconditional key at all
     * — lets unmatched institutions duplicate without limit, which is the
     * exact waste this table exists to stop. */
    uniqueIndex("evaluated_sources_tenant_namekey_state_ux").on(
      t.tenantId,
      t.nameKey,
      t.state,
    ),
    uniqueIndex("evaluated_sources_tenant_nces_ux")
      .on(t.tenantId, t.ncesId)
      .where(sql`${t.ncesId} is not null`),
    /* Drives the daily "what is due for a recheck" sweep. */
    index("evaluated_sources_tenant_recheck_ix").on(t.tenantId, t.recheckAfter),
  ],
);
