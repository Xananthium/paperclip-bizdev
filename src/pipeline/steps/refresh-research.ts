/** Nightly research refresh — a self-rescheduling chain, same shape as
 * `event_rescore` (which documents the slot/failure landmines reused here).
 *
 * The pipeline's job dedupe keys are globally unique and permanent, so the
 * original crawl_site/detect_signals chain runs exactly ONCE per school,
 * forever — evidence goes stale and stays stale while its score
 * contribution silently decays, and REACH keeps quoting years-old text as
 * if fresh (the STALE_RESEARCH failure the judge rubric names but could
 * never see). This sweep re-runs the research chain for accounts that
 * matter, with a per-date runTag threaded through every downstream dedupe
 * key so the chain actually executes again.
 *
 * "Accounts that matter" is quality-over-quantity on purpose: only P3 and
 * above (score ≥ TIERS P3 floor), oldest research first, hard-capped per
 * night — monitor-tier accounts do not earn recurring crawl budget.
 *
 * Bootstrap the first link with scripts/dev/start-refresh-research.ts. */
import { eq, and, isNotNull, gte, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { leads, pages, schools, tenants } from "@/db/schema";
import { domainOf } from "@/crawler/fetch";
import { enqueueJob, type Job } from "@/worker/queue";
import { TIERS } from "@/scoring/spec";
import { localDateString, nextDailyRun, resolveTimeZone } from "./daily-discovery";

const SWEEP_MAX_ATTEMPTS = 2;

/** Research older than this is due for a re-crawl — matches the page
 * cache's own 30-day ok-TTL, so a refresh actually refetches. */
export const REFRESH_AFTER_DAYS = 30;

/** Bounded crawl budget per night. A refresh is a full ~30-page crawl per
 * school; 25 keeps the nightly cost around one league-sweep's worth. */
export const REFRESH_BATCH_CAP = 25;

const P3_FLOOR = TIERS.find((t) => t.name === "P3")?.min ?? 25;

/** ⚠️ jobs_dedupe_ux is unique on dedupe_key ALONE — the tenant id in the
 * key is what keeps tenants' sweeps from swallowing each other. */
export function refreshResearchDedupeKey(tenantId: string, slot: Date, timeZone: string): string {
  return `refresh-research:${tenantId}:${localDateString(slot, timeZone)}`;
}

export async function enqueueRefreshResearch(
  tenantId: string,
  slot: Date,
  timeZone: string,
): Promise<void> {
  await enqueueJob(
    tenantId,
    "refresh_research",
    { slot: slot.toISOString() },
    {
      dedupeKey: refreshResearchDedupeKey(tenantId, slot, timeZone),
      runAfter: slot,
      maxAttempts: SWEEP_MAX_ATTEMPTS,
    },
  );
}

async function sweep(tenantId: string, runTag: string): Promise<void> {
  const cutoff = new Date(Date.now() - REFRESH_AFTER_DAYS * 86_400_000);

  const candidates = await db
    .select({
      schoolId: schools.id,
      name: schools.name,
      websiteUrl: schools.websiteUrl,
      disqualifiedAt: schools.disqualifiedAt,
      score: leads.score,
    })
    .from(leads)
    .innerJoin(schools, eq(leads.schoolId, schools.id))
    .where(
      and(
        eq(leads.tenantId, tenantId),
        gte(leads.score, P3_FLOOR),
        isNotNull(schools.websiteUrl),
      ),
    );

  // Staleness is judged by the freshest cached page for the school's domain
  // (domain extraction is JS, so this is a per-candidate lookup — nightly
  // batch sizes keep that cheap).
  const due: { schoolId: string; name: string; lastFetched: number }[] = [];
  for (const c of candidates) {
    if (c.disqualifiedAt || !c.websiteUrl) continue;
    const [freshest] = await db
      .select({ at: sql<string | null>`max(${pages.fetchedAt})` })
      .from(pages)
      .where(eq(pages.domain, domainOf(c.websiteUrl)));
    const lastFetched = freshest?.at ? new Date(freshest.at).getTime() : 0;
    if (lastFetched < cutoff.getTime()) {
      due.push({ schoolId: c.schoolId, name: c.name, lastFetched });
    }
  }

  due.sort((a, b) => a.lastFetched - b.lastFetched);
  const batch = due.slice(0, REFRESH_BATCH_CAP);

  for (const item of batch) {
    await enqueueJob(
      tenantId,
      "crawl_site",
      { schoolId: item.schoolId, runTag },
      { dedupeKey: `crawl_site:${item.schoolId}:${runTag}` },
    );
  }

  console.log(
    `[refresh_research] tenant ${tenantId}: ${candidates.length} scored candidates, ${due.length} stale, ${batch.length} re-crawls enqueued (tag ${runTag})`,
  );
}

/** FAILURE PATH — identical to eventRescoreStep: tomorrow's link is
 * enqueued whether tonight succeeded or not, and the payload-anchored slot
 * keeps retries across midnight on the same successor row. */
export async function refreshResearchStep(job: Job): Promise<void> {
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, job.tenantId));
  const timeZone = resolveTimeZone(tenant?.settings?.timezone);

  const anchor =
    typeof job.payload.slot === "string" ? new Date(job.payload.slot) : (job.runAfter ?? new Date());
  let nextSlot = nextDailyRun(anchor, timeZone);
  if (job.dedupeKey && refreshResearchDedupeKey(job.tenantId, nextSlot, timeZone) === job.dedupeKey) {
    nextSlot = nextDailyRun(nextSlot, timeZone);
  }

  let failure: unknown;
  try {
    await sweep(job.tenantId, `refresh:${localDateString(anchor, timeZone)}`);
  } catch (err) {
    failure = err;
    console.error(`[refresh_research] sweep failed for tenant ${job.tenantId}:`, err);
  }

  try {
    await enqueueRefreshResearch(job.tenantId, nextSlot, timeZone);
    console.log(
      `[refresh_research] next run ${nextSlot.toISOString()} (${localDateString(nextSlot, timeZone)} ${timeZone})`,
    );
  } catch (err) {
    console.error(`[refresh_research] FAILED to schedule next run for tenant ${job.tenantId}:`, err);
    if (!failure) failure = err;
  }

  if (failure) throw failure;
}
