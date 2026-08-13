/** Daily league-feed discovery — a self-rescheduling chain.
 *
 * There is no cron and no scheduler table. The queue already supports a
 * future-dated `run_after` (claimJob takes `run_after <= now()`), so "run
 * once a day" is expressed as: every run enqueues the NEXT run before it
 * finishes. One pending row per tenant at all times, and the chain is
 * self-healing — see the failure-path note on runDailyDiscovery below.
 *
 * Bootstrap the first link with scripts/dev/start-daily-discovery.ts. */
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { tenants } from "@/db/schema";
import { enqueueJob, type Job } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";
import { discoverFromFeeds } from "@/discovery/feeds";
import { suggestRaceEventsFromFeeds } from "@/discovery/event-feeds";
import { normalizeDefaultState, pickDailyTerritories, resolveTenantTerritory } from "@/territory";
import { getPack } from "./shared";

/** Local wall-clock hour the sweep runs at. Early enough that a tenant
 * sees fresh leads at the start of their working day. */
const DAILY_HOUR = 6;

/** tenants.settings.timezone is optional; US Eastern matches where the
 * existing tenants operate and keeps 06:00 meaningful when unset. */
const DEFAULT_TIMEZONE = "America/New_York";

/** Retries on the SAME calendar day. Kept low deliberately: the chain
 * already re-runs tomorrow regardless of outcome, so exhaustive retries of
 * a full feed sweep buy little. 2 gives one shot at a transient blip. */
const DAILY_MAX_ATTEMPTS = 2;

/* ------------------------------------------------------------------ *
 * Timezone arithmetic
 *
 * Intl only, no date library. Two primitives: read an instant's wall-clock
 * parts in a zone, and turn wall-clock parts in a zone back into an
 * instant. 06:00 never falls in a DST gap (US transitions are at 02:00),
 * so the simple offset-correction round-trip below is sufficient.
 * ------------------------------------------------------------------ */

/** Milliseconds a zone is ahead of UTC at a given instant. */
function zoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asIfUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    // Some ICU builds render midnight as hour 24 under hour12:false.
    get("hour") % 24,
    get("minute"),
    get("second"),
  );
  return asIfUtc - instant.getTime();
}

/** Local calendar date in a zone, as YYYY-MM-DD (en-CA formats that way). */
export function localDateString(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

/** Wall-clock y/m/d hh:00 in `timeZone` → the UTC instant it names.
 * Day overflow (d + 1 past month end) is normalized by Date.UTC. */
function wallClockToInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  timeZone: string,
): Date {
  const wall = Date.UTC(year, month - 1, day, hour);
  // First guess treats the wall time as UTC and subtracts the offset there;
  // re-read the offset at the guess in case the subtraction crossed a DST
  // boundary, and use the corrected value.
  const first = wall - zoneOffsetMs(new Date(wall), timeZone);
  return new Date(wall - zoneOffsetMs(new Date(first), timeZone));
}

/** The next DAILY_HOUR:00 local strictly after `anchor`. */
export function nextDailyRun(anchor: Date, timeZone: string): Date {
  const [year, month, day] = localDateString(anchor, timeZone).split("-").map(Number);
  const today = wallClockToInstant(year, month, day, DAILY_HOUR, timeZone);
  if (today.getTime() > anchor.getTime()) return today;
  return wallClockToInstant(year, month, day + 1, DAILY_HOUR, timeZone);
}

/** ⚠️ jobs_dedupe_ux is unique on dedupe_key ALONE — it is NOT scoped by
 * tenant. An unscoped key like `daily:2026-07-20` would let the first
 * tenant to enqueue block every other tenant's job for that day. The
 * tenant id in the middle is what makes the key safe. */
export function dailyDedupeKey(tenantId: string, slot: Date, timeZone: string): string {
  return `daily-discovery:${tenantId}:${localDateString(slot, timeZone)}`;
}

/** Validated tenant timezone, falling back to DEFAULT_TIMEZONE. Intl
 * throws on an unknown zone, and a typo in settings must not stop the
 * chain dead. */
export function resolveTimeZone(setting: string | undefined): string {
  if (!setting) return DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: setting });
    return setting;
  } catch {
    console.warn(`[daily_discovery] unknown timezone "${setting}" — using ${DEFAULT_TIMEZONE}`);
    return DEFAULT_TIMEZONE;
  }
}

export async function tenantTimeZone(tenantId: string): Promise<string> {
  return (await tenantDiscoverySettings(tenantId)).timeZone;
}

export interface TenantDiscoverySettings {
  timeZone: string;
  /** Only an explicit `false` disables. Tenants bootstrapped before the
   * setting existed have `undefined` and must keep sweeping. */
  enabled: boolean;
  /** Tenant-configured per-run cap, or undefined to use the job payload. */
  limit?: number;
}

export async function tenantDiscoverySettings(
  tenantId: string,
): Promise<TenantDiscoverySettings> {
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  return {
    timeZone: resolveTimeZone(tenant?.settings?.timezone),
    enabled: tenant?.settings?.dailyDiscoveryEnabled !== false,
    limit: tenant?.settings?.dailyDiscoveryLimit,
  };
}

/** Enqueue one link of the chain. Safe to call repeatedly for the same
 * slot: enqueueJob uses onConflictDoNothing, so a duplicate is a no-op. */
export async function enqueueDailyDiscovery(
  tenantId: string,
  slot: Date,
  timeZone: string,
  payload: Record<string, unknown> = {},
): Promise<void> {
  await enqueueJob(
    tenantId,
    "daily_discovery",
    // The slot is carried in the payload rather than read off the clock so
    // every attempt of this job computes the SAME next slot — see below.
    { ...payload, slot: slot.toISOString() },
    {
      dedupeKey: dailyDedupeKey(tenantId, slot, timeZone),
      runAfter: slot,
      maxAttempts: DAILY_MAX_ATTEMPTS,
    },
  );
}

/* ------------------------------------------------------------------ *
 * Handler
 * ------------------------------------------------------------------ */

async function sweep(job: Job, timeZone: string, settingsLimit?: number): Promise<void> {
  // Pack-aware branch: an OSM-hunting pack (config.discoveryHints.
  // osmCategories) sweeps public map data for ITS categories — a business
  // tenant must never wake up to collegiate league-feed noise. Packs
  // without osmCategories keep the original education path untouched.
  const pack = await getPack();
  const hints = (pack.config ?? {}) as {
    discoveryHints?: { osmCategories?: string[]; defaultStates?: string[] };
  };
  const osmCategories = hints.discoveryHints?.osmCategories ?? [];
  if (osmCategories.length > 0) {
    await osmSweep(job, timeZone, settingsLimit, osmCategories, hints.discoveryHints?.defaultStates);
    return;
  }

  await emitActivity(
    job.tenantId,
    "pipeline_kicked",
    "Daily sweep: reading the collegiate sim-racing league feeds …",
  );

  const limit = Math.min(Number(job.payload.limit) || settingsLimit || 100, 500);
  // enqueueCrawls defaults to FALSE in feeds.ts, which gates ONLY the crawl
  // enqueue — a default-options call still writes verdicts and inserts
  // schools, so it is not an inert call (use `dryRun` for that). This job
  // owns the crawl schedule, so it turns the enqueue on explicitly.
  const result = await discoverFromFeeds(job.tenantId, { limit, enqueueCrawls: true });
  const { sweep: feedSweep } = result;

  // Per-source health, one event each for anything not `ok`. A broken
  // reader returning zero schools looks exactly like a quiet day in the
  // totals, so it has to surface in the live feed on its own line.
  for (const source of feedSweep.results) {
    if (source.health === "ok") continue;
    await emitActivity(
      job.tenantId,
      "pipeline_kicked",
      `Feed ${source.source} is ${source.health}: ${source.message ?? "(no detail)"}`,
      {
        meta: {
          source: source.source,
          health: source.health,
          schools: source.schools.length,
          rowsSeen: source.rowsSeen,
          reportedTotal: source.reportedTotal,
          fromCache: source.fromCache,
        },
      },
    );
  }

  // THE SNAPSHOT. Settings → Discovery renders per-source health from this
  // row and never re-reads the feeds itself — a page load must not hammer
  // three unowned third-party endpoints, and a health badge that re-fetches
  // is a health badge that lies about WHEN it was true. Everything the page
  // needs about a source therefore has to be captured here, at run time.
  await emitActivity(
    job.tenantId,
    "feed_swept",
    `Daily sweep done — ${result.inserted} new school(s) researching, ` +
      `${result.alreadyKnown} already known, ${result.rejected} rejected, ` +
      `${result.skipped} previously judged (feeds: ${feedSweep.health})`,
    {
      meta: {
        health: feedSweep.health,
        problems: feedSweep.problems,
        limit,
        inserted: result.inserted,
        alreadyKnown: result.alreadyKnown,
        rejected: result.rejected,
        evaluated: result.evaluated,
        skipped: result.skipped,
        sources: feedSweep.results.map((r) => ({
          source: r.source,
          health: r.health,
          // `message` is required whenever health !== "ok" and is the whole
          // reason a degraded source can be shown as "known-incomplete, and
          // here is exactly what is missing" rather than as an error.
          message: r.message ?? null,
          schools: r.schools.length,
          rowsSeen: r.rowsSeen,
          reportedTotal: r.reportedTotal ?? null,
          fromCache: r.fromCache,
          fetchedAt: r.fetchedAt.toISOString(),
        })),
      },
    },
  );

  console.log(
    `[daily_discovery] ${feedSweep.health}: ${result.inserted} inserted, ` +
      `${result.rejected} rejected, ${result.skipped} skipped`,
  );

  // Race-event suggestions ride the same daily slot but must never sink the
  // school sweep — the feature is additive, so its failure is a loud line in
  // the feed, not a failed job.
  try {
    const events = await suggestRaceEventsFromFeeds(job.tenantId);
    const broken = events.results.filter((r) => r.health === "broken");
    for (const r of broken) {
      await emitActivity(
        job.tenantId,
        "pipeline_kicked",
        `Event schedule ${r.source} is broken: ${r.message ?? "(no detail)"}`,
        { meta: { source: r.source, health: r.health } },
      );
    }
    await emitActivity(
      job.tenantId,
      "pipeline_kicked",
      events.upcoming === 0
        ? `Race-event scan: no upcoming league races published (leagues between seasons)`
        : `Race-event scan: ${events.upcoming} upcoming league race(s), ` +
          `${events.suggested} new suggestion(s) added to Race events`,
      {
        meta: {
          suggested: events.suggested,
          upcoming: events.upcoming,
          sources: events.results.map((r) => ({
            source: r.source,
            health: r.health,
            eventsSeen: r.eventsSeen,
            candidates: r.candidates.length,
            message: r.message ?? null,
          })),
        },
      },
    );
    console.log(
      `[daily_discovery] race-events: ${events.suggested} suggested of ${events.upcoming} upcoming`,
    );
  } catch (err) {
    console.error("[daily_discovery] race-event scan failed:", err);
    await emitActivity(
      job.tenantId,
      "pipeline_kicked",
      `Race-event scan failed: ${err instanceof Error ? err.message : String(err)} — ` +
        `school sweep unaffected`,
      { meta: { raceEventScanFailed: true } },
    );
  }
}

async function osmSweep(
  job: Job,
  timeZone: string,
  settingsLimit: number | undefined,
  categories: string[],
  packDefaultStates?: string[],
): Promise<void> {
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, job.tenantId));
  const resolved = resolveTenantTerritory(tenant?.settings ?? {});
  const codes = resolved.length
    ? resolved
    : (packDefaultStates ?? []).map(normalizeDefaultState);

  if (codes.length === 0) {
    await emitActivity(
      job.tenantId,
      "feed_swept",
      "Daily sweep: no territory configured — the map hunt needs to know where to look. " +
        "Set your territory codes in Settings → Territory (e.g. US-WI, DE, GB), or import " +
        "your client list (CSV).",
      { meta: { health: "degraded", problems: ["no territory codes configured"], sources: [] } },
    );
    return;
  }

  // Rotate a BLOCK of territory entries per day (tenant-tunable via
  // settings.dailyDiscoveryAreas, default 4) so an international territory
  // (~79 areas for all US states + EU + UK) is fully covered in ~3 weeks,
  // not a quarter. The hunts are staggered 10 minutes apart through the
  // day so each free public Overpass mirror still sees one polite query at
  // a time, never a burst.
  const areasPerDay = Math.max(1, Number(tenant?.settings?.dailyDiscoveryAreas) || 4);
  const territories = pickDailyTerritories(codes, areasPerDay);
  const limit = Math.min(Number(job.payload.limit) || settingsLimit || 100, 500);

  await emitActivity(
    job.tenantId,
    "pipeline_kicked",
    `Daily sweep: hunting ${categories.join(", ")} in ${territories.join(", ")} from public map data …`,
  );
  const today = localDateString(new Date(), timeZone);
  for (const [i, territory] of territories.entries()) {
    await enqueueJob(
      job.tenantId,
      "discover_schools",
      { territory, limit },
      {
        dedupeKey: `discover_schools:${job.tenantId}:${territory}:${today}`,
        runAfter: new Date(Date.now() + i * 10 * 60 * 1000),
      },
    );
  }
  console.log(
    `[daily_discovery] OSM pack sweep: enqueued discover_schools for ${territories.join(", ")}`,
  );
}

/** FAILURE PATH — the reason this is not a plain `await work(); await
 * reschedule();`.
 *
 * If discovery throws and we only rescheduled on success, the chain would
 * end there: no pending row, no next run, and daily discovery would be
 * silently off forever with nothing but one `failed` job row to show for
 * it. So tomorrow's job is enqueued whether this run succeeded or not, and
 * the original error is then rethrown so the worker still records it.
 *
 * That rethrow is what makes retries interact with the reschedule, and why
 * this cannot cause a runaway double-enqueue:
 *
 *   - failJob puts the job back to `pending` with a backoff, so attempt 2
 *     re-enters this handler and reaches the reschedule again.
 *   - Both attempts compute the same next slot, because the slot is read
 *     from `job.payload.slot` (immutable across retries) rather than from
 *     the wall clock — a retry that crossed local midnight would otherwise
 *     target a different day and create a second chain.
 *   - Same slot ⇒ same dedupe key ⇒ enqueueJob's onConflictDoNothing turns
 *     every attempt after the first into a no-op.
 *
 * So N attempts produce exactly one row for tomorrow. The failure stays
 * visible on the failed job and in the activity feed; the chain survives.
 *
 * The reschedule is also allowed to fail without masking the real error:
 * a broken chain is reported loudly, but a discovery exception is the more
 * informative one and wins if both happen. */
export async function dailyDiscoveryStep(job: Job): Promise<void> {
  const settings = await tenantDiscoverySettings(job.tenantId);
  const { timeZone } = settings;

  // The Settings → Discovery switch, enforced HERE rather than only in the
  // UI. Turning it off stops the chain by declining to enqueue a successor:
  // this link completes, nothing follows it, and discovery is genuinely off
  // rather than merely hidden. Turning it back on re-bootstraps a link.
  if (!settings.enabled) {
    await emitActivity(
      job.tenantId,
      "feed_swept",
      "Daily discovery is switched off for this workspace — sweep skipped, chain stopped.",
      { meta: { disabled: true } },
    );
    console.log(`[daily_discovery] disabled for tenant ${job.tenantId} — not rescheduling`);
    return;
  }

  const anchor =
    typeof job.payload.slot === "string" ? new Date(job.payload.slot) : (job.runAfter ?? new Date());
  const nextSlot = nextDailyRun(anchor, timeZone);

  let failure: unknown;
  try {
    await sweep(job, timeZone, settings.limit);
  } catch (err) {
    failure = err;
    // Emitted as `feed_swept` so the Discovery tab sees the failure as the
    // newest run rather than showing yesterday's green badges as current.
    await emitActivity(
      job.tenantId,
      "feed_swept",
      `Daily sweep failed: ${err instanceof Error ? err.message : String(err)} — ` +
        `tomorrow's run is still scheduled`,
      { meta: { failed: true, error: err instanceof Error ? err.message : String(err) } },
    );
  }

  try {
    // Carry the limit forward so a tuned chain stays tuned.
    const carried = job.payload.limit !== undefined ? { limit: job.payload.limit } : {};
    await enqueueDailyDiscovery(job.tenantId, nextSlot, timeZone, carried);
    console.log(
      `[daily_discovery] next run ${nextSlot.toISOString()} (${localDateString(nextSlot, timeZone)} ${DAILY_HOUR}:00 ${timeZone})`,
    );
  } catch (err) {
    console.error("[daily_discovery] FAILED TO SCHEDULE NEXT RUN — chain is broken:", err);
    await emitActivity(
      job.tenantId,
      "pipeline_kicked",
      `Could not schedule tomorrow's discovery run: ${err instanceof Error ? err.message : String(err)}`,
      { meta: { chainBroken: true } },
    );
    if (!failure) failure = err;
  }

  if (failure) throw failure;
}
