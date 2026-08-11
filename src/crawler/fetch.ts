/** Cached, polite page fetching. Every fetch goes through: robots check →
 * per-domain rate limit → 30-day page cache → network. */
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { pages } from "@/db/schema";
import { getDomainState, isAllowed, USER_AGENT } from "./robots";
import { acquireDomainSlot } from "./rate-limit";
import { extractPage, type ExtractedPage } from "./extract";
import { isSafeOutboundUrl } from "@/lib/outbound-url";
import { fetchPublic } from "@/lib/net-guard";

const PAGE_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
const MAX_HTML_BYTES = 2_000_000;

/** Failures are cached far more briefly than successes.
 *
 * A successful page is stable, so 30 days is right. A FAILURE is a
 * statement about a moment: a WAF rule, a rate limit, a timeout. Caching
 * those for 30 days too — which is what a single TTL did — meant a retry
 * inside the window never touched the network and the site stayed
 * permanently broken from our side. That is exactly how 17 schools ended up
 * marked unreachable with no way back. */
const TTL_BY_CLASS = {
  /** 2xx — unchanged, and the invariant test/crawler-cache.test.ts guards. */
  ok: PAGE_TTL_MS,
  /** 404/410 — a missing page usually stays missing; keep it long-ish so a
   * guessed-path tactic does not re-probe the same dead URLs every run. */
  notFound: 1000 * 60 * 60 * 24 * 14,
  /** 401/403/429 — policy, not physics. Retry in days, not weeks. */
  blocked: 1000 * 60 * 60 * 24 * 3,
  /** status 0 (timeout/DNS/TLS) and 5xx — transient by definition. */
  transient: 1000 * 60 * 60 * 6,
} as const;

function ttlForStatus(statusCode: number | null): number {
  if (statusCode === null) return TTL_BY_CLASS.ok;
  if (statusCode >= 200 && statusCode < 300) return TTL_BY_CLASS.ok;
  if (statusCode === 401 || statusCode === 403 || statusCode === 429) return TTL_BY_CLASS.blocked;
  if (statusCode === 0 || statusCode >= 500) return TTL_BY_CLASS.transient;
  return TTL_BY_CLASS.notFound;
}

/** Distinguishes "they refused us" from "it broke". Callers use this to
 * decide whether to keep trying the same host at all — see the athletics
 * tactic, which skips same-domain paths once a domain has hard-refused. */
function failureForStatus(statusCode: number | null): "blocked" | "error" {
  return statusCode === 401 || statusCode === 403 || statusCode === 429 ? "blocked" : "error";
}

export interface FetchPageOptions {
  /** Override the status-class TTL. `0` forces a network fetch, which is how
   * an enrichment retry deliberately steps past a stale failure. */
  maxAgeMs?: number;
  /** Also return the raw HTML. Off by default because the crawl issues
   * thousands of fetches and the HTML is up to 2 MB each; only the event
   * capture path needs the DOM (to read sponsor sections by structure
   * rather than by guessing from flat text). A CACHE HIT CANNOT SATISFY
   * THIS — `pages` stores extracted text, not HTML — so a caller that needs
   * the DOM must also pass `maxAgeMs: 0`. */
  withHtml?: boolean;
}

export interface FetchedPage {
  url: string;
  statusCode: number;
  fromCache: boolean;
  page: ExtractedPage | null;
  /** Only present when `withHtml` was requested AND the page came off the
   * network this call. Never set on a cache hit — see FetchPageOptions. */
  html?: string;
  /** "disallowed" | "blocked" | "error" when page is null */
  failure?: string;
}

export function domainOf(url: string): string {
  return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
}

function urlHash(url: string): string {
  return createHash("sha256").update(url).digest("hex");
}

export async function fetchPage(url: string, opts: FetchPageOptions = {}): Promise<FetchedPage> {
  const domain = domainOf(url);
  const hash = urlHash(url);

  // Never let a crawl target reach a private/link-local address. `schools`
  // rows come from user input and federal CSVs, and `pages` already contains
  // rows for localhost from earlier testing.
  if (!isSafeOutboundUrl(url)) {
    return { url, statusCode: 0, fromCache: false, page: null, failure: "disallowed" };
  }

  const [cached] = await db.select().from(pages).where(eq(pages.urlHash, hash));
  // Backwards compatibility: rows written before links/mailtos were persisted
  // have NULL in those columns. We cannot tell "no links on the page" from
  // "links were never stored", and returning [] would silently yield zero
  // links/contacts on every re-crawl. So a legacy row is treated as a cache
  // MISS — it falls through to the network and backfills both columns.
  // Every write below stores arrays, so NULL only ever means "legacy row".
  const cacheUsable =
    cached !== undefined && cached.links !== null && cached.mailtos !== null;
  const ttl = opts.maxAgeMs ?? (cached ? ttlForStatus(cached.statusCode) : PAGE_TTL_MS);
  if (cached && cacheUsable && Date.now() - cached.fetchedAt.getTime() < ttl) {
    if (cached.textContent === null) {
      return {
        url,
        statusCode: cached.statusCode ?? 0,
        fromCache: true,
        page: null,
        failure: failureForStatus(cached.statusCode),
      };
    }
    return {
      url,
      statusCode: cached.statusCode ?? 200,
      fromCache: true,
      page: {
        title: cached.title ?? "",
        text: cached.textContent,
        links: cached.links ?? [],
        mailtos: cached.mailtos ?? [],
        jsonLd: cached.jsonLd ?? [],
        meta: {
          generator: cached.meta?.generator ?? null,
          metaTags: cached.meta?.metaTags ?? [],
          assetHosts: cached.meta?.assetHosts ?? [],
          iframeHosts: cached.meta?.iframeHosts ?? [],
        },
      },
    };
  }

  const domainState = await getDomainState(domain);
  if (domainState.blocked) {
    return { url, statusCode: 0, fromCache: false, page: null, failure: "blocked" };
  }
  if (!isAllowed(domainState.robotsTxt, domain, url)) {
    return { url, statusCode: 0, fromCache: false, page: null, failure: "disallowed" };
  }

  await acquireDomainSlot(domain, domainState.crawlDelayMs);

  let statusCode = 0;
  let extracted: ExtractedPage | null = null;
  let html: string | undefined;
  // Transport facts, merged into pages.meta: the final URL after redirects
  // (https-only detection), server headers, and wall-clock fetch time. Cheap
  // to capture here, impossible to reconstruct later.
  let transport: { finalUrl: string; server: string | null; poweredBy: string | null; fetchMs: number } | null = null;
  const fetchStarted = Date.now();
  try {
    const res = await fetchPublic(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,*/*;q=0.8" },
      signal: AbortSignal.timeout(20_000),
    });
    statusCode = res.status;
    transport = {
      finalUrl: res.url || url,
      server: res.headers.get("server"),
      poweredBy: res.headers.get("x-powered-by"),
      fetchMs: Date.now() - fetchStarted,
    };
    const type = res.headers.get("content-type") ?? "";
    if (res.ok && type.includes("html")) {
      const buf = Buffer.from(await res.arrayBuffer());
      const body = buf.subarray(0, MAX_HTML_BYTES).toString("utf8");
      extracted = extractPage(body, url);
      if (opts.withHtml) html = body;
    }
  } catch {
    statusCode = 0;
  }

  const values = {
    domain,
    url,
    urlHash: hash,
    statusCode,
    title: extracted?.title ?? null,
    textContent: extracted?.text ?? null,
    // Always an array, never null — see the legacy-row note above.
    links: extracted?.links ?? [],
    mailtos: extracted?.mailtos ?? [],
    jsonLd: extracted?.jsonLd ?? [],
    // Nullable (jsonLd-style): rows written before this column stay NULL and
    // stay cached — NULL means "not captured", never forces a refetch.
    meta: extracted || transport ? { ...(extracted?.meta ?? {}), ...(transport ?? {}) } : null,
    fetchedAt: new Date(),
  };
  await db
    .insert(pages)
    .values(values)
    .onConflictDoUpdate({ target: pages.urlHash, set: values });

  if (!extracted) {
    return { url, statusCode, fromCache: false, page: null, failure: failureForStatus(statusCode) };
  }
  return { url, statusCode, fromCache: false, page: extracted, html };
}

/** Fetch a non-HTML resource (sitemap XML) through the same robots and
 * politeness gates as a page, but WITHOUT touching the `pages` table.
 *
 * `pages` is the HTML cache; its legacy-row rule keys off `textContent`
 * being null, so writing XML rows into it would either pollute that
 * invariant or add rows that always read as failures. A sitemap is cheap to
 * re-fetch and is not page content, so it simply is not cached here. */
export async function fetchRaw(
  url: string,
  maxBytes = MAX_HTML_BYTES,
): Promise<{ body: Buffer | null; statusCode: number; failure?: string }> {
  if (!isSafeOutboundUrl(url)) return { body: null, statusCode: 0, failure: "disallowed" };
  const domain = domainOf(url);
  const domainState = await getDomainState(domain);
  if (domainState.blocked) return { body: null, statusCode: 0, failure: "blocked" };
  if (!isAllowed(domainState.robotsTxt, domain, url)) {
    return { body: null, statusCode: 0, failure: "disallowed" };
  }
  await acquireDomainSlot(domain, domainState.crawlDelayMs);
  try {
    const res = await fetchPublic(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/xml,text/xml,*/*;q=0.8" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      return { body: null, statusCode: res.status, failure: failureForStatus(res.status) };
    }
    const buf = Buffer.from(await res.arrayBuffer());
    return { body: buf.subarray(0, maxBytes), statusCode: res.status };
  } catch {
    return { body: null, statusCode: 0, failure: "error" };
  }
}

/** A URL that repeats a path segment, or nests absurdly deep, is a crawler
 * trap rather than a page. One school burned 9 of its 32-page budget on
 * `/facultystaff/facultystaff/facultystaff/…/lookup.cfm`. */
export function isCrawlerTrap(url: string): boolean {
  let segments: string[];
  try {
    segments = new URL(url).pathname.split("/").filter(Boolean);
  } catch {
    return true;
  }
  if (segments.length > 8) return true;
  const seen = new Set<string>();
  for (const segment of segments) {
    const key = segment.toLowerCase();
    if (seen.has(key)) return true;
    seen.add(key);
  }
  return false;
}

export interface CrawlResult {
  pagesVisited: { url: string; title: string; text: string }[];
  mailtos: { email: string; context: string; sourceUrl: string }[];
  failures: number;
  /** Failures that were a refusal (401/403/429/robots) rather than a
   * breakage. A zero-page crawl means something very different depending on
   * which of these is non-zero: "they blocked us" is permanent until
   * something changes, "it timed out" deserves another go. Optional so
   * every existing CrawlResult literal stays valid. */
  blocked?: number;
  transient?: number;
}

/** Sitemap-first, priority-pattern site crawl, capped at maxPages.
 * onPage fires per successfully-fetched page (used for the activity feed). */
export async function crawlSite(
  startUrl: string,
  priorityPatterns: string[],
  maxPages = 30,
  onPage?: (page: { url: string; title: string }) => void | Promise<void>,
): Promise<CrawlResult> {
  const domain = domainOf(startUrl);
  const visited = new Set<string>();
  const result: CrawlResult = {
    pagesVisited: [],
    mailtos: [],
    failures: 0,
    blocked: 0,
    transient: 0,
  };

  const queue: { url: string; priority: number }[] = [{ url: startUrl, priority: 100 }];

  const priorityOf = (url: string, label: string): number => {
    const target = `${url.toLowerCase()} ${label.toLowerCase()}`;
    let score = 0;
    for (const pattern of priorityPatterns) {
      if (target.includes(pattern.toLowerCase())) score += 10;
    }
    return score;
  };

  while (queue.length > 0 && result.pagesVisited.length < maxPages) {
    queue.sort((a, b) => b.priority - a.priority);
    const next = queue.shift()!;
    const norm = next.url.replace(/[#?].*$/, "").replace(/\/$/, "");
    if (visited.has(norm)) continue;
    visited.add(norm);

    const fetched = await fetchPage(next.url);
    if (!fetched.page) {
      result.failures += 1;
      if (fetched.failure === "blocked" || fetched.failure === "disallowed") {
        result.blocked = (result.blocked ?? 0) + 1;
      } else {
        result.transient = (result.transient ?? 0) + 1;
      }
      continue;
    }
    result.pagesVisited.push({
      url: next.url,
      title: fetched.page.title,
      text: fetched.page.text,
    });
    if (onPage) {
      try {
        await onPage({ url: next.url, title: fetched.page.title });
      } catch {
        // feed callback must never break the crawl
      }
    }
    for (const m of fetched.page.mailtos) {
      result.mailtos.push({ ...m, sourceUrl: next.url });
    }
    for (const link of fetched.page.links) {
      try {
        if (domainOf(link.url) !== domain) continue;
      } catch {
        continue;
      }
      const linkNorm = link.url.replace(/[#?].*$/, "").replace(/\/$/, "");
      if (visited.has(linkNorm)) continue;
      if (isCrawlerTrap(link.url)) continue;
      const priority = priorityOf(link.url, link.label);
      if (queue.length < 500) queue.push({ url: link.url, priority });
    }
  }

  return result;
}
