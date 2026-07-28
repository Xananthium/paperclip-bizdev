/** Sitemap discovery and parsing.
 *
 * The previous `recrawl_with_sitemap` tactic never parsed a sitemap: it
 * asked `fetchPage` for /sitemap.xml, and `fetchPage` only extracts when the
 * content-type is HTML, so it always got null and fell through to three
 * guessed paths. This module does the job the tactic claimed to do.
 *
 * A sitemap is the site telling us where its pages are, which beats
 * guessing `/staff` and hoping — especially on the CMSs where the staff
 * directory lives somewhere unguessable.
 *
 * Everything here is capped. A sitemap is attacker-influenced input (any
 * site we crawl controls it), and sitemap indexes can nest, so an
 * unbounded parser is a denial-of-service on ourselves. */
import * as cheerio from "cheerio";
import { gunzipSync } from "node:zlib";
import { fetchRaw } from "./fetch";

const MAX_SITEMAP_BYTES = 20_000_000;
const MAX_SITEMAPS = 5;
const MAX_URLS = 5_000;
/** One level of <sitemapindex> nesting. Deeper is a loop or a trap. */
const MAX_INDEX_DEPTH = 1;

/** URL patterns worth fetching out of a sitemap, most promising first. */
const INTERESTING = [
  /staff-?directory/i,
  /\bstaff\b/i,
  /\bdirectory\b/i,
  /\bfaculty\b/i,
  /coach/i,
  /athletic/i,
  /esports?/i,
  /contact/i,
  /people/i,
];

export interface ParsedSitemap {
  /** <urlset><url><loc> entries. */
  urls: string[];
  /** <sitemapindex><sitemap><loc> entries — sitemaps of sitemaps. */
  sitemaps: string[];
}

/** Pure XML → locations. Never throws: malformed XML yields empty lists,
 * because a broken sitemap is a normal thing to meet on the open web, not
 * an exceptional condition. */
export function parseSitemap(xml: string): ParsedSitemap {
  const urls: string[] = [];
  const sitemaps: string[] = [];
  try {
    const $ = cheerio.load(xml, { xmlMode: true });
    $("sitemapindex > sitemap > loc").each((_, el) => {
      if (sitemaps.length >= MAX_SITEMAPS) return;
      const loc = $(el).text().trim();
      if (loc) sitemaps.push(loc);
    });
    $("urlset > url > loc").each((_, el) => {
      if (urls.length >= MAX_URLS) return;
      const loc = $(el).text().trim();
      if (loc) urls.push(loc);
    });
  } catch {
    return { urls: [], sitemaps: [] };
  }
  return { urls, sitemaps };
}

/** Sitemap URLs a robots.txt advertises. We already cache robots.txt per
 * domain, so this costs nothing and beats guessing. */
export function sitemapsFromRobots(robotsTxt: string | null): string[] {
  if (!robotsTxt) return [];
  const out: string[] = [];
  for (const line of robotsTxt.split(/\r?\n/)) {
    const m = /^\s*sitemap\s*:\s*(\S+)/i.exec(line);
    if (m && out.length < MAX_SITEMAPS) out.push(m[1].trim());
  }
  return out;
}

/** Rank sitemap URLs by how likely they are to be a staff directory.
 * Anything matching nothing scores 0 and is dropped by the caller. */
export function rankSitemapUrls(urls: string[], limit = 10): string[] {
  const scored = urls
    .map((url) => {
      let score = 0;
      INTERESTING.forEach((re, i) => {
        if (re.test(url)) score += INTERESTING.length - i;
      });
      return { url, score };
    })
    .filter((u) => u.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((u) => u.url);
}

function decode(body: Buffer, url: string): string {
  if (url.endsWith(".gz")) {
    try {
      return gunzipSync(body).toString("utf8");
    } catch {
      return "";
    }
  }
  return body.toString("utf8");
}

/** Fetch and parse one sitemap URL, following an index one level deep.
 * Returns the interesting page URLs, ranked. */
export async function discoverUrlsFromSitemaps(
  candidates: string[],
  limit = 10,
): Promise<string[]> {
  const seen = new Set<string>();
  const collected: string[] = [];
  let fetches = 0;

  const walk = async (sitemapUrl: string, depth: number): Promise<void> => {
    if (fetches >= MAX_SITEMAPS || seen.has(sitemapUrl)) return;
    seen.add(sitemapUrl);
    fetches += 1;

    const res = await fetchRaw(sitemapUrl, MAX_SITEMAP_BYTES);
    if (!res.body) return;
    const parsed = parseSitemap(decode(res.body, sitemapUrl));
    collected.push(...parsed.urls);

    if (depth < MAX_INDEX_DEPTH) {
      for (const nested of parsed.sitemaps) {
        if (collected.length >= MAX_URLS) break;
        await walk(nested, depth + 1);
      }
    }
  };

  for (const candidate of candidates) {
    if (fetches >= MAX_SITEMAPS) break;
    await walk(candidate, 0);
  }

  return rankSitemapUrls(collected, limit);
}
