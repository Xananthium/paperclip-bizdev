/** Contact enrichment — the pipeline's main AI decision point. If the crawl
 * already surfaced a sendable contact, move on. Otherwise consult the
 * routing adapter (Needle) for WHICH enrichment route to try next; a
 * deterministic priority order runs when the router is down or answers
 * badly. Each route is tried at most once per run; then we mark exhausted.
 *
 * A school whose own website blocks us is NOT skipped. Its athletics domain
 * is usually a different host that answers fine, and that is where the
 * coaches are — see @/crawler/athletics. */
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { schools, contacts, pages, enrichmentAttempts } from "@/db/schema";
import { fetchPage, domainOf, type CrawlResult } from "@/crawler/fetch";
import {
  discoverContacts as extractContacts,
  type DiscoveredContact,
} from "@/crawler/contacts";
import {
  ATHLETICS_STAFF_PATHS,
  filterAthleticsContacts,
  isVendorRoot,
  rankAthleticsHosts,
  registrableDomain,
  type StoredLink,
} from "@/crawler/athletics";
import { discoverUrlsFromSitemaps, sitemapsFromRobots } from "@/crawler/sitemap";
import { getDomainState } from "@/crawler/robots";
import { decideTool } from "../orchestrator";
import {
  enrichmentToolSchemas,
  enrichmentToolSpecs,
  ENRICHMENT_FALLBACK_ORDER,
  type EnrichmentToolName,
} from "../tools";
import { enqueueJob, type Job } from "@/worker/queue";
import { assignPersonasWhereEmpty } from "@/personas/assign";
import { getSchool, getTenant, sendableContact, setLeadStage, ensureLead } from "./shared";

const STAFF_PATHS = ["/staff", "/directory", "/staff-directory", "/about/staff", "/faculty", "/our-staff", "/departments"];
const ATHLETICS_PATHS = ["/athletics", "/activities", "/clubs", "/athletics/staff", "/sports"];

type School = Awaited<ReturnType<typeof getSchool>>;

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

/** Candidate athletics hosts for a school, cheapest source first. */
async function athleticsHostsFor(school: School, hint?: string): Promise<string[]> {
  const out: string[] = [];
  const add = (value: string | null | undefined) => {
    if (!value) return;
    try {
      const host = new URL(value.startsWith("http") ? value : `https://${value}`).hostname
        .toLowerCase()
        .replace(/^www\./, "");
      // A human-pasted or router-suggested host still passes the vendor
      // denylist — the guardrail is not conditional on where it came from.
      if (host && !isVendorRoot(host) && !out.includes(host)) out.push(host);
    } catch {
      /* not a host */
    }
  };

  // 1. Set by a human on the Needs-research worklist. Most trustworthy.
  add(school.athleticsUrl);

  // 2. Mine links the school's own site already published. Zero network.
  if (school.websiteUrl) {
    const rows = await db
      .select({ links: pages.links })
      .from(pages)
      .where(eq(pages.domain, domainOf(school.websiteUrl)))
      .limit(200);
    const links: StoredLink[] = [];
    for (const row of rows) {
      for (const link of row.links ?? []) links.push(link as StoredLink);
    }
    for (const host of rankAthleticsHosts(links, domainOf(school.websiteUrl))) add(host);
  }

  // 3. The router's hint, last: it is a guess from a 26M model.
  add(hint);

  return out.slice(0, 2);
}

/** Crawl the athletics site. Guardrail 3 is applied AFTER extraction (see
 * filterAthleticsContacts) because extraction has a second source — page
 * text — that filtering mailtos alone does not cover. */
async function athleticsFetch(
  school: School,
  hint?: string,
): Promise<{ crawl: CrawlResult; host: string | null }> {
  const hosts = await athleticsHostsFor(school, hint);

  for (const host of hosts) {
    const crawl = await targetedFetch(`https://${host}/`, ATHLETICS_STAFF_PATHS);
    if (crawl.pagesVisited.length > 0) return { crawl, host };
  }
  return { crawl: emptyCrawl(), host: hosts[0] ?? null };
}

/** Read the site's own sitemap(s) and fetch the directory pages they list. */
async function sitemapFetch(baseUrl: string): Promise<CrawlResult> {
  const origin = new URL(baseUrl).origin;
  const domainState = await getDomainState(domainOf(baseUrl));
  const candidates = [
    ...sitemapsFromRobots(domainState.robotsTxt),
    `${origin}/sitemap.xml`,
    `${origin}/sitemap_index.xml`,
  ];
  const urls = await discoverUrlsFromSitemaps(candidates, 10);

  const result: CrawlResult = { pagesVisited: [], mailtos: [], failures: 0 };
  for (const url of urls) {
    const fetched = await fetchPage(url);
    if (!fetched.page) {
      result.failures += 1;
      continue;
    }
    result.pagesVisited.push({ url: fetched.url, title: fetched.page.title, text: fetched.page.text });
    for (const m of fetched.page.mailtos) result.mailtos.push({ ...m, sourceUrl: fetched.url });
    if (result.mailtos.length > 0) break;
  }
  return result;
}

interface TacticContext {
  school: School;
  args: Record<string, unknown>;
}

interface TacticResult {
  crawl: CrawlResult;
  /** Which host/path the tactic actually used, for the attempt log. */
  detail?: string | null;
  /** Applied to the extracted contacts before anything is written. Off-domain
   * tactics use this to enforce that a contact really belongs to this school. */
  filter?: (discovered: DiscoveredContact[]) => DiscoveredContact[];
}

/** Every tactic, keyed by tool name. `satisfies` makes a missing entry a
 * COMPILE error — the previous if/else chain silently ran the sitemap route
 * for any name it did not recognise. */
const TACTICS = {
  crawl_athletics_domain: async ({ school, args }: TacticContext): Promise<TacticResult> => {
    const hint = typeof args.host === "string" ? args.host : undefined;
    const { crawl, host } = await athleticsFetch(school, hint);
    const schoolDomain = school.websiteUrl ? domainOf(school.websiteUrl) : "";
    return {
      crawl,
      detail: host,
      filter: (discovered) =>
        host ? filterAthleticsContacts(discovered, schoolDomain, host) : [],
    };
  },
  crawl_staff_directory: async ({ school, args }: TacticContext): Promise<TacticResult> => {
    if (!school.websiteUrl) return { crawl: emptyCrawl() };
    const hint = typeof args.path_hint === "string" ? args.path_hint : null;
    const paths = hint && hint.startsWith("/") ? [hint, ...STAFF_PATHS] : STAFF_PATHS;
    return { crawl: await targetedFetch(school.websiteUrl, paths), detail: paths[0] };
  },
  crawl_athletics_pages: async ({ school }: TacticContext): Promise<TacticResult> => {
    if (!school.websiteUrl) return { crawl: emptyCrawl() };
    return { crawl: await targetedFetch(school.websiteUrl, ATHLETICS_PATHS), detail: "on-domain" };
  },
  recrawl_with_sitemap: async ({ school }: TacticContext): Promise<TacticResult> => {
    if (!school.websiteUrl) return { crawl: emptyCrawl() };
    return { crawl: await sitemapFetch(school.websiteUrl), detail: "sitemap" };
  },
  mark_exhausted: async (): Promise<TacticResult> => ({ crawl: emptyCrawl() }),
} satisfies Record<EnrichmentToolName, (ctx: TacticContext) => Promise<TacticResult>>;

function emptyCrawl(): CrawlResult {
  return { pagesVisited: [], mailtos: [], failures: 0 };
}

/** Tactics that only ever touch the school's own domain. Skipped when that
 * domain has hard-refused us — retrying a WAF that already said no wastes
 * ~7 requests per round and teaches it we are a bot worth blocking. */
/** Tactics that only make sense for a school. See the company gate below. */
const ATHLETICS_TACTICS: EnrichmentToolName[] = [
  "crawl_athletics_domain",
  "crawl_athletics_pages",
];

const SAME_DOMAIN_TACTICS: EnrichmentToolName[] = [
  "crawl_staff_directory",
  "crawl_athletics_pages",
  "recrawl_with_sitemap",
];

/** Mark a school as "we looked everywhere and found nobody".
 *
 * Deliberately does NOT overwrite `blocked` or `unreachable`. Those record
 * why the site could not be READ, and that is the more useful fact for a
 * human picking up the account — "their site refuses us, paste the
 * athletics URL" is actionable, "exhausted" is not. The attempts log
 * already records that every tactic was tried, so nothing is lost by
 * leaving the fetch status alone. */
async function markExhausted(school: School): Promise<void> {
  if (school.crawlStatus === "blocked" || school.crawlStatus === "unreachable") return;
  await db.update(schools).set({ crawlStatus: "exhausted" }).where(eq(schools.id, school.id));
}

export async function discoverContactsStep(job: Job): Promise<void> {
  const schoolId = String(job.payload.schoolId ?? "");
  const round = typeof job.payload.round === "number" ? job.payload.round : 0;
  // Attempts are grouped by run. Defaulting to the UTC date means the
  // pipeline naturally gets one fresh set of attempts per day without every
  // caller in the chain having to thread an id through; the requeue script
  // passes an explicit runId to force a clean set right now.
  const runId =
    typeof job.payload.runId === "string" && job.payload.runId
      ? job.payload.runId
      : new Date().toISOString().slice(0, 10);

  const school = await getSchool(schoolId);
  const tenant = await getTenant(job.tenantId);
  const lead = await ensureLead(job.tenantId, school.id);

  const proceed = async () => {
    const contact = await sendableContact(job.tenantId, school.id);
    if (contact) await setLeadStage(lead.id, "contacts_found");
    const runTag = typeof job.payload.runTag === "string" && job.payload.runTag ? job.payload.runTag : null;
    await enqueueJob(job.tenantId, "score_lead", { schoolId: school.id, ...(runTag ? { runTag } : {}) }, {
      dedupeKey: `score_lead:${school.id}:${runId}`,
    });
  };

  if (school.disqualifiedAt) {
    console.log(`[discover_contacts] ${school.name}: disqualified, skipping`);
    return;
  }

  if (await sendableContact(job.tenantId, school.id)) {
    await proceed();
    return;
  }
  // No website at all is the only hard stop. A blocked or unreachable site
  // is NOT: the athletics domain is a different host.
  if (!school.websiteUrl && !school.athleticsUrl) {
    await proceed();
    return;
  }

  // Tactics already tried in THIS run, read from the attempts log rather
  // than the job payload (which vanished with a dropped job and could not
  // survive a second run — see enrichmentAttempts' doc comment).
  const attempted = await db
    .select({ tactic: enrichmentAttempts.tactic })
    .from(enrichmentAttempts)
    .where(
      and(eq(enrichmentAttempts.schoolId, school.id), eq(enrichmentAttempts.runId, runId)),
    );
  const tried = new Set(attempted.map((a) => a.tactic));

  const hardBlocked = school.crawlStatus === "blocked" || school.crawlStatus === "unreachable";
  const allowed = ENRICHMENT_FALLBACK_ORDER.filter((t) => {
    if (tried.has(t)) return false;
    if (hardBlocked && SAME_DOMAIN_TACTICS.includes(t)) return false;
    // A sponsor company has no athletics department. Running these on
    // Domino's would spend the crawl budget probing /athletics and
    // /sports for pages that cannot exist, and would burn one of the
    // account's limited attempts doing it.
    if (school.type === "company" && ATHLETICS_TACTICS.includes(t)) return false;
    return true;
  });

  if (allowed.length === 0 || (allowed.length === 1 && allowed[0] === "mark_exhausted")) {
    await markExhausted(school);
    await proceed();
    return;
  }

  // Needle is a 26M single-shot router: short imperative queries route far
  // better than status-report prose (verified empirically — long summaries
  // return []).
  const stateSummary =
    `find staff contact emails for ${school.name}` +
    (tried.size ? ` (already tried: ${[...tried].join(", ")})` : "");

  const decision = await decideTool<EnrichmentToolName>({
    jobId: job.id,
    tenantId: job.tenantId,
    schoolId: school.id,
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
    await markExhausted(school);
    await recordAttempt(job.tenantId, school.id, decision.tool, runId, "skipped", 0, null);
    await proceed();
    return;
  }

  const { crawl, detail, filter } = await TACTICS[decision.tool]({ school, args: decision.args });

  // The account's type picks the title allowlist and the generic-inbox
  // rule. A sponsor's "Partnerships Manager" is invisible to the school
  // list, and `marketing@` — often a company's only published address — is
  // blocked by it.
  const discovered = extractContacts(crawl, school.type);
  let keep = filter ? filter(discovered) : discovered;

  // A company's contacts must live on the company's own domain.
  //
  // The first real sponsor run credited "St. Louis Wheel" with
  // nancy@insightrocks.com — their web agency, reachable from their footer.
  // Exactly the Hillsdale failure in a new place: a page we crawled for one
  // account contains addresses belonging to another. Schools are covered by
  // the athletics filter; nothing covered companies.
  //
  // Dropping a parent company's address (Safety-Kleen publishes
  // @cleanharbors.com) is the right trade: no contact beats a contact at a
  // company we never actually verified.
  if (school.type === "company" && school.websiteUrl) {
    const own = registrableDomain(domainOf(school.websiteUrl));
    const before = keep.length;
    keep = keep.filter((c) => {
      const at = c.email.lastIndexOf("@");
      return at >= 0 && registrableDomain(c.email.slice(at + 1)) === own;
    });
    if (keep.length < before) {
      console.log(
        `[discover_contacts] ${school.name}: dropped ${before - keep.length} off-domain contact(s)`,
      );
    }
  }

  // At a company, a contact must have a RECOGNISED SPONSORSHIP TITLE.
  //
  // Measured, not assumed: 29 real sponsor sites produced ten addresses and
  // not one belonged to an identifiable person in a sponsorship role. What
  // came back was gdpr@, giftcards@, supplierdiversity@, an order desk, a
  // privacy opt-out — each with a scraped "name" like "For International"
  // or "Manchester Rd", because the name guesser grabs any capitalised
  // phrase near the address.
  //
  // Companies do not publish their partnerships manager, and no amount of
  // blocklist will turn a customer-service inbox into one. So the crawl
  // stores a company contact only when it identified the ROLE. Everything
  // else is left for a person to enter by hand, which the manual path
  // already supports and which is how these are really found.
  if (school.type === "company") {
    const before = keep.length;
    keep = keep.filter((c) => c.title !== null);
    if (keep.length < before) {
      console.log(
        `[discover_contacts] ${school.name}: dropped ${before - keep.length} untitled contact(s) — no sponsorship role identified`,
      );
    }
  }

  let inserted = 0;
  for (const c of keep) {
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
    inserted += 1;
  }

  await recordAttempt(
    job.tenantId,
    school.id,
    decision.tool,
    runId,
    inserted > 0 ? "found" : "empty",
    inserted,
    detail ?? null,
  );

  // The athletics site can be reachable when the school's own domain is
  // not. Finding contacts there means the account is workable again.
  if (inserted > 0 && school.crawlStatus === "unreachable") {
    await db.update(schools).set({ crawlStatus: "crawled" }).where(eq(schools.id, school.id));
  }

  // Newly discovered contacts get their buyer persona (auto-match fills
  // NULL only — manual picks survive).
  await assignPersonasWhereEmpty(job.tenantId, school.id);

  if (await sendableContact(job.tenantId, school.id)) {
    await proceed();
    return;
  }

  // Loop with this attempt recorded (new job so each round is small +
  // resumable). The dedupe key carries the runId, so a later run over the
  // same school is not silently swallowed by jobs_dedupe_ux.
  await enqueueJob(
    job.tenantId,
    "discover_contacts",
    { schoolId: school.id, runId, round: round + 1 },
    { dedupeKey: `discover_contacts:${school.id}:${runId}:${round + 1}` },
  );
}

async function recordAttempt(
  tenantId: string,
  schoolId: string,
  tactic: string,
  runId: string,
  outcome: "found" | "empty" | "skipped" | "error",
  contactsFound: number,
  detail: string | null,
): Promise<void> {
  try {
    await db.insert(enrichmentAttempts).values({
      tenantId,
      schoolId,
      tactic,
      runId,
      outcome,
      contactsFound,
      detail,
    });
  } catch {
    // The log must never break the pipeline it is logging.
  }
}
