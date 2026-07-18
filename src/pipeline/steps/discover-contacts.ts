/** Contact enrichment — the pipeline's main AI decision point. If the crawl
 * already surfaced a sendable contact, move on. Otherwise consult the
 * routing adapter (Needle) for WHICH enrichment route to try next; a
 * deterministic priority order runs when the router is down or answers
 * badly. Each route is tried at most once; then we mark exhausted. */
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { schools, contacts } from "@/db/schema";
import { fetchPage, domainOf, type CrawlResult } from "@/crawler/fetch";
import { discoverContacts as extractContacts } from "@/crawler/contacts";
import { decideTool } from "../orchestrator";
import {
  enrichmentToolSchemas,
  enrichmentToolSpecs,
  ENRICHMENT_FALLBACK_ORDER,
  type EnrichmentToolName,
} from "../tools";
import { enqueueJob, type Job } from "@/worker/queue";
import { getSchool, getTenant, sendableContact, setLeadStage, ensureLead } from "./shared";

const STAFF_PATHS = ["/staff", "/directory", "/staff-directory", "/about/staff", "/faculty", "/our-staff", "/departments"];
const ATHLETICS_PATHS = ["/athletics", "/activities", "/clubs", "/athletics/staff", "/sports"];

async function targetedFetch(
  baseUrl: string,
  paths: string[],
): Promise<CrawlResult> {
  const origin = new URL(baseUrl).origin;
  const result: CrawlResult = { pagesVisited: [], mailtos: [], failures: 0 };
  for (const path of paths) {
    const fetched = await fetchPage(`${origin}${path}`);
    if (!fetched.page) {
      result.failures += 1;
      continue;
    }
    result.pagesVisited.push({
      url: fetched.url,
      title: fetched.page.title,
      text: fetched.page.text,
    });
    for (const m of fetched.page.mailtos) {
      result.mailtos.push({ ...m, sourceUrl: fetched.url });
    }
    // Follow directory-looking links one level deep (staff pages often
    // paginate by letter/department).
    for (const link of fetched.page.links.slice(0, 200)) {
      if (result.pagesVisited.length >= 12) break;
      if (!/staff|directory|faculty|coach/i.test(`${link.url} ${link.label}`)) continue;
      try {
        if (domainOf(link.url) !== domainOf(baseUrl)) continue;
      } catch {
        continue;
      }
      const sub = await fetchPage(link.url);
      if (sub.page) {
        result.pagesVisited.push({ url: sub.url, title: sub.page.title, text: sub.page.text });
        for (const m of sub.page.mailtos) {
          result.mailtos.push({ ...m, sourceUrl: sub.url });
        }
      }
    }
    if (result.mailtos.length > 0) break; // found a live directory — enough
  }
  return result;
}

async function sitemapFetch(baseUrl: string): Promise<CrawlResult> {
  const origin = new URL(baseUrl).origin;
  const result: CrawlResult = { pagesVisited: [], mailtos: [], failures: 0 };
  const fetched = await fetchPage(`${origin}/sitemap.xml`);
  // sitemap.xml isn't HTML so fetchPage stores nothing useful; fall back to
  // fetching a few common CMS staff URLs instead.
  if (!fetched.page) {
    return targetedFetch(baseUrl, ["/apps/staff", "/site/staff", "/page/staff-directory"]);
  }
  return result;
}

export async function discoverContactsStep(job: Job): Promise<void> {
  const schoolId = String(job.payload.schoolId ?? "");
  const tried = Array.isArray(job.payload.tried)
    ? (job.payload.tried as EnrichmentToolName[])
    : [];

  const school = await getSchool(schoolId);
  const tenant = await getTenant(job.tenantId);
  const lead = await ensureLead(job.tenantId, school.id);

  const proceed = async () => {
    const contact = await sendableContact(job.tenantId, school.id);
    if (contact) await setLeadStage(lead.id, "contacts_found");
    await enqueueJob(job.tenantId, "score_lead", { schoolId: school.id }, {
      dedupeKey: `score_lead:${school.id}`,
    });
  };

  if (await sendableContact(job.tenantId, school.id)) {
    await proceed();
    return;
  }
  if (!school.websiteUrl || school.crawlStatus === "unreachable") {
    await proceed();
    return;
  }

  const allowed = ENRICHMENT_FALLBACK_ORDER.filter((t) => !tried.includes(t));
  if (allowed.length === 0 || (allowed.length === 1 && allowed[0] === "mark_exhausted")) {
    await db.update(schools).set({ crawlStatus: "exhausted" }).where(eq(schools.id, school.id));
    await proceed();
    return;
  }

  const contactCount = (await db.select({ id: contacts.id }).from(contacts).where(eq(contacts.schoolId, school.id))).length;
  const stateSummary =
    `School ${school.name} (${school.type.replace("_", " ")}): site crawled, ` +
    `${contactCount} contacts found but none with a usable email. ` +
    `Enrichment already tried: ${tried.length ? tried.join(", ") : "none"}. ` +
    `Pick the next way to find staff contact emails.`;

  const decision = await decideTool<EnrichmentToolName>({
    jobId: job.id,
    tenantId: job.tenantId,
    routingAdapterId: tenant.settings.routingAdapter,
    stateSummary,
    specs: enrichmentToolSpecs,
    schemas: enrichmentToolSchemas,
    allowed,
    fallback: allowed[0],
  });

  console.log(
    `[discover_contacts] ${school.name}: ${decision.tool} (${decision.viaAI ? "via AI" : "fallback"})`,
  );

  if (decision.tool === "mark_exhausted") {
    await db.update(schools).set({ crawlStatus: "exhausted" }).where(eq(schools.id, school.id));
    await proceed();
    return;
  }

  let crawl: CrawlResult;
  if (decision.tool === "crawl_staff_directory") {
    const hint = typeof decision.args.path_hint === "string" ? decision.args.path_hint : null;
    const paths = hint && hint.startsWith("/") ? [hint, ...STAFF_PATHS] : STAFF_PATHS;
    crawl = await targetedFetch(school.websiteUrl, paths);
  } else if (decision.tool === "crawl_athletics_pages") {
    crawl = await targetedFetch(school.websiteUrl, ATHLETICS_PATHS);
  } else {
    crawl = await sitemapFetch(school.websiteUrl);
  }

  for (const c of extractContacts(crawl)) {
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

  if (await sendableContact(job.tenantId, school.id)) {
    await proceed();
    return;
  }

  // Loop with this attempt recorded (new job so each round is small + resumable).
  await enqueueJob(
    job.tenantId,
    "discover_contacts",
    { schoolId: school.id, tried: [...tried, decision.tool] },
    { dedupeKey: `discover_contacts:${school.id}:${tried.length + 1}` },
  );
}
