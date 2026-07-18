/** Crawl a school's site (polite, capped, priority-pattern ordered), store
 * pages + any contacts surfaced by mailto links, then hand off to signal
 * detection. */
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { schools, contacts } from "@/db/schema";
import { crawlSite } from "@/crawler/fetch";
import { discoverContacts } from "@/crawler/contacts";
import { enqueueJob, type Job } from "@/worker/queue";
import { ensureLead, getPack, getSchool, setLeadStage } from "./shared";

export async function crawlSiteStep(job: Job): Promise<void> {
  const schoolId = String(job.payload.schoolId ?? "");
  const school = await getSchool(schoolId);

  if (!school.websiteUrl) {
    await db
      .update(schools)
      .set({ crawlStatus: "unreachable" })
      .where(eq(schools.id, school.id));
    return;
  }

  await db.update(schools).set({ crawlStatus: "crawling" }).where(eq(schools.id, school.id));

  const pack = await getPack();
  const patterns = pack.config.crawlPriorityPatterns ?? [];
  const result = await crawlSite(school.websiteUrl, patterns, 30);

  const status =
    result.pagesVisited.length > 0 ? "crawled" : ("unreachable" as const);
  await db.update(schools).set({ crawlStatus: status }).where(eq(schools.id, school.id));

  for (const c of discoverContacts(result)) {
    await db
      .insert(contacts)
      .values({
        tenantId: job.tenantId,
        schoolId: school.id,
        name: c.name,
        title: c.title,
        email: c.email,
        emailConfidence: c.emailConfidence,
        sourceUrl: c.sourceUrl,
      })
      .onConflictDoNothing();
  }

  const lead = await ensureLead(job.tenantId, school.id);
  await setLeadStage(lead.id, "crawled");

  console.log(
    `[crawl_site] ${school.name}: ${result.pagesVisited.length} pages, ${result.failures} failures`,
  );

  if (status === "crawled") {
    await enqueueJob(job.tenantId, "detect_signals", { schoolId: school.id }, {
      dedupeKey: `detect_signals:${school.id}`,
    });
  }
}
