/** Fan-out: enqueue crawl_site for every pending school of this tenant.
 * (Schools arrive via CSV/NCES import or manual add.) */
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { schools } from "@/db/schema";
import { enqueueJob, type Job } from "@/worker/queue";

export async function discoverSchools(job: Job): Promise<void> {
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
