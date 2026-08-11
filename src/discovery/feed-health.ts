/** Read-side of league-feed health, for Settings → Discovery.
 *
 * WHY THIS EXISTS INSTEAD OF CALLING readAllFeeds() ON PAGE LOAD
 *
 * The obvious implementation — render the settings page by sweeping the
 * feeds — is wrong three ways. It puts three unowned third-party endpoints
 * (one of them a rate-limited Google Sheet, one a single unowned proxy) on
 * the critical path of a page load, so opening Settings twice hammers them
 * twice. It takes tens of seconds. And, worst, it answers the wrong
 * question: the customer needs to know the state of THE RUN THAT ACTUALLY
 * FED THEIR PIPELINE, not the state of the feeds at the instant they
 * happened to click. A badge that re-fetches is a badge that cannot say
 * when it was true.
 *
 * So the daily job writes a full per-source snapshot into its `feed_swept`
 * activity event (see src/pipeline/steps/daily-discovery.ts) and this
 * module reads it back. No new table, no migration, no third-party traffic
 * on render, and the timestamp shown is the real run's timestamp.
 *
 * Everything here parses defensively: the meta blob is jsonb written by a
 * past deploy, so it is treated as untrusted shape, not as a typed object.
 */
import { and, desc, eq, sql as dsql } from "drizzle-orm";
import { db } from "@/db/client";
import { activityEvents, jobs } from "@/db/schema";
import { CIL_LEAGUES, type FeedHealth } from "./feeds";

/** `never-run` is a read-side state only — no reader ever returns it. It
 * means "this source is in the catalog but absent from the last snapshot",
 * which is itself worth showing: a reader that silently stopped being
 * called looks identical to a healthy one if you only render what ran. */
export type SourceHealth = FeedHealth | "never-run";

export interface FeedSourceSnapshot {
  source: string;
  health: SourceHealth;
  /** Required by the engine whenever health !== "ok"; this is what turns
   * an amber badge into an actionable "here is what is missing". */
  message: string | null;
  schools: number | null;
  rowsSeen: number | null;
  /** What the source claims exists. Greater than `schools` means we are
   * knowingly missing institutions (NACE's hard 100-of-183 cap). */
  reportedTotal: number | null;
  fromCache: boolean;
  fetchedAt: string | null;
}

export interface DiscoverySnapshot {
  /** When the run that produced `sources` happened. Null = never run. */
  ranAt: string | null;
  /** Rolled-up health of that run. Null = never run. */
  health: FeedHealth | null;
  sources: FeedSourceSnapshot[];
  counts: {
    inserted: number | null;
    alreadyKnown: number | null;
    rejected: number | null;
    evaluated: number | null;
    skipped: number | null;
  };
  /** Set when the most recent run threw before producing per-source
   * results. The `sources` below are then the last run that DID produce
   * them — stale, and labelled as such by `ranAt` vs `lastFailure.at`. */
  lastFailure: { at: string; error: string } | null;
  /** True when the newest event says the chain is switched off. */
  disabled: boolean;
}

/** Every source the engine is expected to read. Derived from the engine's
 * own league list so adding a league can't quietly skip the dashboard. */
export function expectedSources(): string[] {
  return ["enascar", ...CIL_LEAGUES.map((l) => `cil:${l.label}`), "nace"];
}

/* ------------------------------------------------------------------ *
 * Defensive meta parsing
 * ------------------------------------------------------------------ */

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

const HEALTHS: FeedHealth[] = ["ok", "empty-expected", "degraded", "broken"];

/** Anything we cannot positively recognise as a health value becomes
 * `broken`. An unreadable status is an unknown status, and the whole
 * premise of this engine is that unknown is never reported as fine. */
function health(v: unknown): FeedHealth {
  return HEALTHS.includes(v as FeedHealth) ? (v as FeedHealth) : "broken";
}

function parseSource(v: unknown): FeedSourceSnapshot | null {
  if (!isRecord(v)) return null;
  const source = str(v.source);
  if (!source) return null;
  return {
    source,
    health: health(v.health),
    message: str(v.message),
    schools: num(v.schools),
    rowsSeen: num(v.rowsSeen),
    reportedTotal: num(v.reportedTotal),
    fromCache: v.fromCache === true,
    fetchedAt: str(v.fetchedAt),
  };
}

/* ------------------------------------------------------------------ *
 * Queries
 * ------------------------------------------------------------------ */

export interface SnapshotOptions {
  /** The source catalog to render against. Defaults to the league-feed
   * catalog; an OSM-pack tenant passes its territory (`map:WI`, …) so the
   * page shows the hunt it actually runs, not collegiate feeds. */
  expected?: string[];
  /** Merge the newest snapshot PER SOURCE across recent runs instead of
   * reading only the newest event. The feed sweep reads every source in
   * one run, so one event is the whole picture — but the map hunt rotates
   * one state per run, and only-the-newest would show every other state as
   * never-run the morning after it was hunted. */
  mergePerSource?: boolean;
}

/** How many recent sweep events the per-source merge may look back
 * through. Covers a full territory rotation (max ~50 states) plus retries;
 * anything older than that genuinely deserves a fresh run. */
const MERGE_LOOKBACK = 60;

/** Newest sweep event with a usable per-source array, plus the newest
 * sweep event of any kind. Two queries rather than one because a run that
 * THREW has no per-source data, and blanking the table in that case would
 * hide which source was last known broken. */
export async function readDiscoverySnapshot(
  tenantId: string,
  options: SnapshotOptions = {},
): Promise<DiscoverySnapshot> {
  const catalog = options.expected ?? expectedSources();
  const [newest] = await db
    .select({ meta: activityEvents.meta, createdAt: activityEvents.createdAt })
    .from(activityEvents)
    .where(and(eq(activityEvents.tenantId, tenantId), eq(activityEvents.type, "feed_swept")))
    .orderBy(desc(activityEvents.createdAt))
    .limit(1);

  const sourceEvents = await db
    .select({ meta: activityEvents.meta, createdAt: activityEvents.createdAt })
    .from(activityEvents)
    .where(
      and(
        eq(activityEvents.tenantId, tenantId),
        eq(activityEvents.type, "feed_swept"),
        // jsonb_typeof guards the length call — jsonb_array_length raises on
        // a non-array, and a malformed old meta row must not 500 the page.
        dsql`jsonb_typeof(${activityEvents.meta} -> 'sources') = 'array'
             and jsonb_array_length(${activityEvents.meta} -> 'sources') > 0`,
      ),
    )
    .orderBy(desc(activityEvents.createdAt))
    .limit(options.mergePerSource ? MERGE_LOOKBACK : 1);
  const [withSources] = sourceEvents;

  const newestMeta = isRecord(newest?.meta) ? newest.meta : {};
  const lastFailure =
    newest && newestMeta.failed === true
      ? { at: newest.createdAt.toISOString(), error: str(newestMeta.error) ?? "unknown error" }
      : null;

  const neverRun = (source: string): FeedSourceSnapshot => ({
    source,
    health: "never-run",
    message: null,
    schools: null,
    rowsSeen: null,
    reportedTotal: null,
    fromCache: false,
    fetchedAt: null,
  });

  const empty: DiscoverySnapshot = {
    ranAt: null,
    health: null,
    sources: catalog.map(neverRun),
    counts: {
      inserted: null,
      alreadyKnown: null,
      rejected: null,
      evaluated: null,
      skipped: null,
    },
    lastFailure,
    disabled: newestMeta.disabled === true,
  };

  if (!withSources) return empty;

  const meta = isRecord(withSources.meta) ? withSources.meta : {};
  // Newest-first event order means first-write-wins per source name gives
  // each source its most recent snapshot. Without mergePerSource the list
  // holds exactly one event, so this reduces to the original behavior —
  // and a feed source that vanished from the newest full sweep still
  // surfaces as never-run rather than resurrecting stale data.
  const byName = new Map<string, FeedSourceSnapshot>();
  for (const event of sourceEvents) {
    const m = isRecord(event.meta) ? event.meta : {};
    const parsed = Array.isArray(m.sources)
      ? m.sources.map(parseSource).filter((s): s is FeedSourceSnapshot => s !== null)
      : [];
    for (const s of parsed) if (!byName.has(s.source)) byName.set(s.source, s);
  }

  // Catalog order, catalog membership: a source that vanished from the run
  // still gets a row (as `never-run`) instead of quietly disappearing, and
  // a source the run produced that we did not expect is appended rather
  // than dropped.
  const sources: FeedSourceSnapshot[] = catalog.map((name) => byName.get(name) ?? neverRun(name));
  for (const s of byName.values()) {
    if (!sources.some((x) => x.source === s.source)) sources.push(s);
  }

  return {
    ranAt: withSources.createdAt.toISOString(),
    health: HEALTHS.includes(meta.health as FeedHealth) ? (meta.health as FeedHealth) : "broken",
    sources,
    counts: {
      inserted: num(meta.inserted),
      alreadyKnown: num(meta.alreadyKnown),
      rejected: num(meta.rejected),
      evaluated: num(meta.evaluated),
      skipped: num(meta.skipped),
    },
    lastFailure,
    disabled: newestMeta.disabled === true,
  };
}

/** The next slot as the QUEUE actually has it, not as arithmetic predicts.
 * If the chain broke, this is null and the page says so — which is the
 * point: a computed "next run 06:00" would be a comforting fiction. */
export async function pendingDiscoveryRun(tenantId: string): Promise<Date | null> {
  const [row] = await db
    .select({ runAfter: jobs.runAfter })
    .from(jobs)
    .where(
      and(
        eq(jobs.tenantId, tenantId),
        eq(jobs.type, "daily_discovery"),
        eq(jobs.status, "pending"),
      ),
    )
    .orderBy(jobs.runAfter)
    .limit(1);
  return row?.runAfter ?? null;
}
