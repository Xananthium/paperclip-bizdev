/** Discovery + fan-out.
 *
 * With payload {state, limit}: AUTONOMOUS discovery — pull every college in
 * that state from the federal IPEDS directory, insert the ones we don't
 * already know, and start researching them. No lists, no manual work.
 *
 * Without a state: legacy fan-out — enqueue crawls for pending schools
 * (CSV/NCES imports, manual adds). */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { schools } from "@/db/schema";
import { enqueueJob, type Job } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";
import { discoverColleges } from "@/discovery/nces";

async function autonomousDiscovery(job: Job, state: string, limit: number): Promise<void> {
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
  const state = typeof job.payload.state === "string" ? job.payload.state : null;
  if (state) {
    const limit = Math.min(Number(job.payload.limit) || 25, 100);
    await autonomousDiscovery(job, state, limit);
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
