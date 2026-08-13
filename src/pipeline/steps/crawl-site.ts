/** Crawl a school's site (polite, capped, priority-pattern ordered), store
 * pages + any contacts surfaced by mailto links, then hand off to signal
 * detection. */
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { schools, contacts } from "@/db/schema";
import { crawlSite } from "@/crawler/fetch";
import { discoverContacts } from "@/crawler/contacts";
import { enqueueJob, type Job } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";
import { assignPersonasWhereEmpty } from "@/personas/assign";
import { ensureLead, getPack, getSchool, setLeadStage } from "./shared";

/** Two retries, an hour apart, then leave it to the worklist. Enough to
 * ride out a DNS blip or a maintenance window; not enough to keep knocking
 * on a site that is genuinely gone. */
const MAX_CRAWL_RETRIES = 2;
const CRAWL_RETRY_BASE_MS = 60 * 60 * 1000;

export async function crawlSiteStep(job: Job): Promise<void> {
  const schoolId = String(job.payload.schoolId ?? "");
  const school = await getSchool(schoolId);
  // A refresh run (see refresh-research.ts) carries a runTag so the whole
  // downstream chain gets fresh dedupe keys — without it, the globally
  // unique done-rows from the FIRST crawl block every re-research forever.
  const runTag = typeof job.payload.runTag === "string" && job.payload.runTag ? job.payload.runTag : null;
  const tagSuffix = runTag ? `:${runTag}` : "";

  // A disqualified account is not a prospect. Stopping here rather than at
  // the draft gate means we also stop spending crawl budget and hitting
  // their servers — the polite reading of "do not contact" is to stop
  // touching them at all, not to keep researching quietly.
  if (school.disqualifiedAt) {
    console.log(`[crawl_site] ${school.name}: disqualified (${school.disqualifiedReason}), skipping`);
    return;
  }

  if (!school.websiteUrl) {
    await db
      .update(schools)
      .set({ crawlStatus: "unreachable" })
      .where(eq(schools.id, school.id));
    await emitActivity(job.tenantId, "crawl_failed", `${school.name}: no website on file`, {
      schoolId: school.id,
    });
    return;
  }

  await db.update(schools).set({ crawlStatus: "crawling" }).where(eq(schools.id, school.id));
  await emitActivity(job.tenantId, "crawl_started", `Crawling ${school.websiteUrl} …`, {
    schoolId: school.id,
  });

  const pack = await getPack();
  const patterns = pack.config.crawlPriorityPatterns ?? [];
  const result = await crawlSite(school.websiteUrl, patterns, 30, (page) =>
    emitActivity(job.tenantId, "page_fetched", `Fetched: ${page.title || page.url}`, {
      schoolId: school.id,
      meta: { url: page.url },
    }),
  );

  // A zero-page crawl is not one condition. "They refused us" (403/429/
  // robots) is a policy decision that will not change on a retry; a timeout
  // or 5xx is a moment in time and deserves another go. Collapsing both to
  // `unreachable` is how four reachable schools — UIC among them — were
  // written off permanently after a single transient failure.
  const attempt = typeof job.payload.attempt === "number" ? job.payload.attempt : 0;
  const wasBlocked = (result.blocked ?? 0) > 0 && result.pagesVisited.length === 0;
  const status =
    result.pagesVisited.length > 0 ? "crawled" : wasBlocked ? "blocked" : ("unreachable" as const);

  await db.update(schools).set({ crawlStatus: status }).where(eq(schools.id, school.id));
  await emitActivity(
    job.tenantId,
    status === "crawled" ? "crawl_finished" : "crawl_failed",
    status === "crawled"
      ? `Crawl of ${school.name} done — ${result.pagesVisited.length} pages read`
      : status === "blocked"
        ? `${school.name}: site refused our crawler — trying the athletics domain instead`
        : `${school.name}: site unreachable (${result.transient ?? 0} transient failures)`,
    {
      schoolId: school.id,
      meta: {
        pages: result.pagesVisited.length,
        failures: result.failures,
        blocked: result.blocked ?? 0,
        transient: result.transient ?? 0,
        attempt,
      },
    },
  );

  // Transient failure: come back later, bounded. Blocked sites are not
  // retried — the answer will be the same, and the athletics tactic in
  // discover_contacts is the real route in.
  if (status === "unreachable" && attempt < MAX_CRAWL_RETRIES) {
    const delayMs = CRAWL_RETRY_BASE_MS * 2 ** attempt;
    await enqueueJob(
      job.tenantId,
      "crawl_site",
      { schoolId: school.id, attempt: attempt + 1, ...(runTag ? { runTag } : {}) },
      {
        dedupeKey: `crawl_site:${school.id}:retry:${attempt + 1}${tagSuffix}`,
        runAfter: new Date(Date.now() + delayMs),
      },
    );
  }

  for (const c of discoverContacts(result, school.type)) {
    const inserted = await db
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
      .onConflictDoNothing()
      .returning({ id: contacts.id });
    if (inserted.length > 0 && c.title) {
      await emitActivity(
        job.tenantId,
        "contact_found",
        `Contact found: ${c.name ?? c.email} — ${c.title}`,
        { schoolId: school.id, meta: { sourceUrl: c.sourceUrl } },
      );
    }
  }

  // Newly discovered contacts get their buyer persona (auto-match fills
  // NULL only — manual picks survive).
  await assignPersonasWhereEmpty(job.tenantId, school.id);

  const lead = await ensureLead(job.tenantId, school.id);
  await setLeadStage(lead.id, "crawled");

  console.log(
    `[crawl_site] ${school.name}: ${result.pagesVisited.length} pages, ${result.failures} failures`,
  );

  if (status === "crawled") {
    await enqueueJob(job.tenantId, "detect_signals", { schoolId: school.id, ...(runTag ? { runTag } : {}) }, {
      dedupeKey: `detect_signals:${school.id}${tagSuffix}`,
    });
  } else {
    // The chain used to stop dead here, which is the deeper reason blocked
    // schools had no contacts: they never reached discover_contacts at all,
    // so its athletics tactic never got a chance. Signal detection is
    // genuinely pointless with zero pages, but enrichment is not — the
    // athletics site is a different host.
    await enqueueJob(job.tenantId, "discover_contacts", { schoolId: school.id, ...(runTag ? { runTag } : {}) }, {
      dedupeKey: `discover_contacts:${school.id}:post-${status}${tagSuffix}`,
    });
  }
}
