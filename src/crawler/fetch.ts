/** Cached, polite page fetching. Every fetch goes through: robots check →
 * per-domain rate limit → 30-day page cache → network. */
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { pages } from "@/db/schema";
import { getDomainState, isAllowed, USER_AGENT } from "./robots";
import { acquireDomainSlot } from "./rate-limit";
import { extractPage, type ExtractedPage } from "./extract";

const PAGE_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
const MAX_HTML_BYTES = 2_000_000;

export interface FetchedPage {
  url: string;
  statusCode: number;
  fromCache: boolean;
  page: ExtractedPage | null;
  /** "disallowed" | "blocked" | "error" when page is null */
  failure?: string;
}

export function domainOf(url: string): string {
  return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
}

function urlHash(url: string): string {
  return createHash("sha256").update(url).digest("hex");
}

export async function fetchPage(url: string): Promise<FetchedPage> {
  const domain = domainOf(url);
  const hash = urlHash(url);

  const [cached] = await db.select().from(pages).where(eq(pages.urlHash, hash));
  // Backwards compatibility: rows written before links/mailtos were persisted
  // have NULL in those columns. We cannot tell "no links on the page" from
  // "links were never stored", and returning [] would silently yield zero
  // links/contacts on every re-crawl. So a legacy row is treated as a cache
  // MISS — it falls through to the network and backfills both columns.
  // Every write below stores arrays, so NULL only ever means "legacy row".
  const cacheUsable =
    cached !== undefined && cached.links !== null && cached.mailtos !== null;
  if (cached && cacheUsable && Date.now() - cached.fetchedAt.getTime() < PAGE_TTL_MS) {
    if (cached.textContent === null) {
      return { url, statusCode: cached.statusCode ?? 0, fromCache: true, page: null, failure: "error" };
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
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,*/*;q=0.8" },
      signal: AbortSignal.timeout(20_000),
      redirect: "follow",
    });
    statusCode = res.status;
    const type = res.headers.get("content-type") ?? "";
    if (res.ok && type.includes("html")) {
      const buf = Buffer.from(await res.arrayBuffer());
      extracted = extractPage(buf.subarray(0, MAX_HTML_BYTES).toString("utf8"), url);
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
    fetchedAt: new Date(),
  };
  await db
    .insert(pages)
    .values(values)
    .onConflictDoUpdate({ target: pages.urlHash, set: values });

  if (!extracted) {
    return { url, statusCode, fromCache: false, page: null, failure: "error" };
  }
  return { url, statusCode, fromCache: false, page: extracted };
}

export interface CrawlResult {
  pagesVisited: { url: string; title: string; text: string }[];
  mailtos: { email: string; context: string; sourceUrl: string }[];
  failures: number;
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
  const result: CrawlResult = { pagesVisited: [], mailtos: [], failures: 0 };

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
      const priority = priorityOf(link.url, link.label);
      if (queue.length < 500) queue.push({ url: link.url, priority });
    }
  }

  return result;
}
