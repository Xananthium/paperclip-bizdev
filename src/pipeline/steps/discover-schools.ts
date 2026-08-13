/** Discovery + fan-out.
 *
 * With payload {territory, limit} (or legacy {state, limit}): AUTONOMOUS
 * discovery — hunt that territory for prospects, insert the ones we don't
 * already know, and start researching them. No lists, no manual work.
 * `territory` is a canonical code ("US-WI", "DE" — src/territory.ts);
 * legacy jobs carry a bare `state` meaning `US-<state>`.
 *
 * Without either: legacy fan-out — enqueue crawls for pending schools
 * (CSV/NCES imports, manual adds). */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { schools } from "@/db/schema";
import { enqueueJob, type Job } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";
import { discoverColleges } from "@/discovery/nces";
import { discoverBusinesses } from "@/discovery/overpass";
import { parseTerritoryCode } from "@/territory";
import { getPack } from "./shared";

/** Autonomous discovery, vertical-driven. A pack hunts via free OSM data ONLY
 * when it explicitly declares discoveryHints.osmCategories — a deliberate,
 * unambiguous opt-in set by the maker's category picker. Every other pack
 * (education/esports and anything without categories) keeps its original
 * college-directory + league-feed behavior, so the school-finder we started
 * with is untouched. Both paths feed the same crawl → detect → score chain. */
async function autonomousDiscovery(job: Job, territory: string, limit: number): Promise<void> {
  const pack = await getPack();
  const categories = pack.config?.discoveryHints?.osmCategories ?? [];
  if (categories.length > 0) {
    await autonomousBusinessDiscovery(job, territory, limit, categories);
    return;
  }
  // The college directory (IPEDS) is US-only and keyed by bare state code —
  // strip a canonical "US-WI" back down to "WI"; a legacy bare state passes
  // through unchanged.
  const parsed = parseTerritoryCode(territory);
  const usState = parsed?.kind === "subdivision" ? parsed.subdivision! : territory;
  await autonomousCollegeDiscovery(job, usState, limit);
}

/** Free, key-less business hunt for an arbitrary vertical (auto shops, roofers,
 * gyms, clinics …) from OSM by category, deduped on website. */
async function autonomousBusinessDiscovery(
  job: Job,
  territory: string,
  limit: number,
  categories: string[],
): Promise<void> {
  await emitActivity(
    job.tenantId,
    "pipeline_kicked",
    `Searching public map data for ${categories.join(", ")} in ${territory} …`,
  );
  const { candidates, health, problems, ok } = await discoverBusinesses(categories, {
    territory,
    limit,
  });

  const urls = candidates.map((c) => c.websiteUrl);
  const known = urls.length
    ? await db
        .select({ websiteUrl: schools.websiteUrl })
        .from(schools)
        .where(and(eq(schools.tenantId, job.tenantId), inArray(schools.websiteUrl, urls)))
    : [];
  const knownUrls = new Set(known.map((k) => k.websiteUrl));
  const fresh = candidates.filter((c) => !knownUrls.has(c.websiteUrl)).slice(0, limit);

  let started = 0;
  for (const c of fresh) {
    const [school] = await db
      .insert(schools)
      .values({
        tenantId: job.tenantId,
        name: c.name,
        type: "company",
        city: c.city,
        state: c.state,
        country: c.country,
        websiteUrl: c.websiteUrl,
        source: "search",
      })
      .returning();
    await enqueueJob(job.tenantId, "crawl_site", { schoolId: school.id }, {
      dedupeKey: `crawl_site:${school.id}`,
    });
    started++;
  }
  await emitActivity(
    job.tenantId,
    "pipeline_kicked",
    `Found ${candidates.length} in ${territory} — researching ${started} new (${knownUrls.size} already known). ${health}`,
    { meta: { total: candidates.length, started, alreadyKnown: knownUrls.size, health } },
  );

  // THE SNAPSHOT for Settings → Discovery, same contract as the feed sweep
  // (see daily-discovery.ts): the page renders per-source health from this
  // event and never re-queries Overpass on load. The map hunt is rotational
  // — one territory entry per run — so each run writes ONE `map:<territory
  // code>` source (map:US-WI, map:DE) and the read side merges the newest
  // snapshot per source across runs. COMPAT: snapshots written before the
  // canonical grammar used bare-state names (`map:WI`); those rows will show
  // as extra appended sources on Settings → Discovery until they age out —
  // acceptable, the names are opaque to feed-health. A hunt where every
  // mirror failed is `broken`, not a quiet day: zero candidates then means
  // "we do not know".
  await emitActivity(
    job.tenantId,
    "feed_swept",
    `Map hunt ${territory}: ${ok ? `${candidates.length} found, ${started} new` : health}`,
    {
      meta: {
        health: ok ? "ok" : "broken",
        problems,
        inserted: started,
        alreadyKnown: knownUrls.size,
        evaluated: candidates.length,
        rejected: 0,
        skipped: 0,
        sources: [
          {
            source: `map:${territory}`,
            health: ok ? "ok" : "broken",
            message: ok ? null : `${health}${problems.length ? ` — ${problems.join("; ")}` : ""}`,
            schools: ok ? candidates.length : null,
            rowsSeen: ok ? candidates.length : null,
            reportedTotal: null,
            fromCache: false,
            fetchedAt: new Date().toISOString(),
          },
        ],
      },
    },
  );
  console.log(`[discover_schools] ${territory}: ${candidates.length} businesses, ${started} new crawls — ${health}`);

  // A broken hunt (every mirror busy) returns ok:false WITHOUT throwing, so
  // the queue's crash-backoff never engages and the daily dedupe key blocks a
  // re-enqueue until tomorrow — one busy hour used to cost the whole day.
  // Recover inside the day instead: re-enqueue the same hunt a few hours out
  // (a morning failure at European peak lands the retry in the EU evening),
  // capped so a dead network can't loop.
  const attempt = Number(job.payload.discoveryRetry) || 0;
  if (!ok && attempt < MAX_BROKEN_HUNT_RETRIES) {
    const day = new Date().toISOString().slice(0, 10);
    await enqueueJob(
      job.tenantId,
      "discover_schools",
      { territory, limit, discoveryRetry: attempt + 1 },
      {
        dedupeKey: `discover_schools:${job.tenantId}:${territory}:${day}:retry${attempt + 1}`,
        runAfter: new Date(Date.now() + BROKEN_HUNT_RETRY_MS),
      },
    );
    console.log(
      `[discover_schools] ${territory}: hunt broken — retry ${attempt + 1}/${MAX_BROKEN_HUNT_RETRIES} in ${BROKEN_HUNT_RETRY_MS / 3_600_000}h`,
    );
  }
}

/** Same-day recovery for a broken map hunt: two more shots, 4 hours apart. */
const MAX_BROKEN_HUNT_RETRIES = 2;
const BROKEN_HUNT_RETRY_MS = 4 * 60 * 60 * 1000;

async function autonomousCollegeDiscovery(job: Job, state: string, limit: number): Promise<void> {
  await emitActivity(
    job.tenantId,
    "pipeline_kicked",
    `Searching the federal directory for colleges in ${state} …`,
  );
  const found = await discoverColleges(state);

  const known = await db
    .select({ ncesId: schools.ncesId })
    .from(schools)
    .where(
      and(
        eq(schools.tenantId, job.tenantId),
        inArray(schools.ncesId, found.map((f) => f.ncesId)),
      ),
    );
  const knownIds = new Set(known.map((k) => k.ncesId));
  const fresh = found.filter((f) => !knownIds.has(f.ncesId)).slice(0, limit);

  let started = 0;
  for (const f of fresh) {
    const [school] = await db
      .insert(schools)
      .values({
        tenantId: job.tenantId,
        name: f.name,
        type: "college",
        city: f.city,
        state: f.state,
        websiteUrl: f.websiteUrl,
        ncesId: f.ncesId,
        source: "nces",
      })
      .returning();
    await enqueueJob(job.tenantId, "crawl_site", { schoolId: school.id }, {
      dedupeKey: `crawl_site:${school.id}`,
    });
    started++;
  }
  await emitActivity(
    job.tenantId,
    "pipeline_kicked",
    `Found ${found.length} colleges in ${state} — researching ${started} new (${knownIds.size} already known)`,
    { meta: { totalInState: found.length, started, alreadyKnown: knownIds.size } },
  );
  console.log(`[discover_schools] ${state}: ${found.length} found, ${started} new crawls`);
}

export async function discoverSchools(job: Job): Promise<void> {
  // `territory` is a canonical code; legacy jobs (enqueued before the
  // grammar existed, or by old callers) carry a bare `state` that has
  // always meant a US state — upgrade it to "US-XX" here so a stale queue
  // drains correctly across the deploy.
  const territoryPayload =
    typeof job.payload.territory === "string" ? job.payload.territory : null;
  const legacyState = typeof job.payload.state === "string" ? job.payload.state : null;
  const territory =
    territoryPayload ?? (legacyState ? `US-${legacyState.trim().toUpperCase()}` : null);
  if (territory) {
    const limit = Math.min(Number(job.payload.limit) || 25, 100);
    await autonomousDiscovery(job, territory, limit);
    return;
  }

  const pending = await db
    .select({ id: schools.id })
    .from(schools)
    .where(
      and(eq(schools.tenantId, job.tenantId), eq(schools.crawlStatus, "pending")),
    );
  for (const school of pending) {
    await enqueueJob(job.tenantId, "crawl_site", { schoolId: school.id }, {
      dedupeKey: `crawl_site:${school.id}`,
    });
  }
  console.log(`[discover_schools] enqueued ${pending.length} crawls`);
}
