/** HTML → text + link extraction (cheerio). */
import * as cheerio from "cheerio";

export interface ExtractedPage {
  title: string;
  text: string;
  links: { url: string; label: string }[];
  mailtos: { email: string; context: string }[];
  /** schema.org blocks parsed out of `<script type="application/ld+json">`.
   *
   * Read BEFORE the `<script>` strip below, which used to destroy them. On
   * an event page this is by far the best data on the page: schema.org/Event
   * publishes name, startDate, endDate, location and `sponsor` as fields,
   * so it needs no guessing at all. Malformed blocks are skipped, never
   * thrown — one bad block must not cost us the page. */
  jsonLd: unknown[];
  /** Head + asset facts read BEFORE the script/iframe strip (same reasoning
   * as jsonLd). Builder fingerprints live here — `<meta name="generator">`
   * and CDN hostnames in src/href attributes never reach the visible text
   * that signal patterns historically matched against. Transport facts
   * (final URL, headers, timing) are merged in at fetch time. */
  meta: PageHeadMeta;
}

export interface PageHeadMeta {
  /** `<meta name="generator" content>` — Wix/Squarespace/WordPress/Duda… */
  generator: string | null;
  /** First bounded slice of name/property meta tags (og:site_name etc.). */
  metaTags: { name: string; content: string }[];
  /** Deduped hostnames from script[src], link[href], img[src]. */
  assetHosts: string[];
  /** Deduped iframe src hostnames (parking pages, linktree embeds). */
  iframeHosts: string[];
}

const MAX_META_TAGS = 30;
const MAX_ASSET_HOSTS = 50;

const MAX_TEXT_CHARS = 200_000;
/** A single JSON-LD block big enough to hold a whole event catalogue is
 * still small; this only guards against a pathological page. */
const MAX_JSONLD_CHARS = 400_000;

export function extractPage(html: string, baseUrl: string): ExtractedPage {
  const $ = cheerio.load(html);

  const jsonLd: unknown[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).contents().text().trim();
    if (!raw || raw.length > MAX_JSONLD_CHARS) return;
    try {
      jsonLd.push(JSON.parse(raw));
    } catch {
      // Unparseable block — common enough on real sites. Skip it.
    }
  });

  const meta: PageHeadMeta = {
    generator: $('meta[name="generator"]').first().attr("content")?.trim() || null,
    metaTags: [],
    assetHosts: [],
    iframeHosts: [],
  };
  $("meta[name], meta[property]").each((_, el) => {
    if (meta.metaTags.length >= MAX_META_TAGS) return false;
    const name = ($(el).attr("name") ?? $(el).attr("property") ?? "").trim();
    const content = ($(el).attr("content") ?? "").trim().slice(0, 300);
    if (name && content) meta.metaTags.push({ name, content });
  });
  const hostOf = (raw: string | undefined): string | null => {
    if (!raw) return null;
    try {
      return new URL(raw, baseUrl).hostname.toLowerCase();
    } catch {
      return null;
    }
  };
  const assetHosts = new Set<string>();
  $("script[src], link[href], img[src]").each((_, el) => {
    if (assetHosts.size >= MAX_ASSET_HOSTS) return false;
    const host = hostOf($(el).attr("src") ?? $(el).attr("href"));
    if (host) assetHosts.add(host);
  });
  meta.assetHosts = [...assetHosts];
  const iframeHosts = new Set<string>();
  $("iframe[src]").each((_, el) => {
    const host = hostOf($(el).attr("src"));
    if (host) iframeHosts.add(host);
  });
  meta.iframeHosts = [...iframeHosts];

  $("script, style, noscript, svg, iframe").remove();

  const title = $("title").first().text().trim();

  const links: { url: string; label: string }[] = [];
  const mailtos: { email: string; context: string }[] = [];

  $("a[href]").each((_, el) => {
    const href = $(el).attr("href")?.trim();
    if (!href) return;
    const label = $(el).text().replace(/\s+/g, " ").trim();
    if (href.toLowerCase().startsWith("mailto:")) {
      const email = href.slice(7).split("?")[0].trim().toLowerCase();
      if (email.includes("@")) {
        // Context: the surrounding block's text helps name/title matching.
        const context = $(el)
          .closest("li, tr, td, p, div")
          .first()
          .text()
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 300);
        mailtos.push({ email, context });
      }
      return;
    }
    try {
      const abs = new URL(href, baseUrl);
      if (abs.protocol === "http:" || abs.protocol === "https:") {
        abs.hash = "";
        links.push({ url: abs.toString(), label });
      }
    } catch {
      // ignore malformed URLs
    }
  });

  const text = $("body").text().replace(/\s+/g, " ").trim().slice(0, MAX_TEXT_CHARS);

  return { title, text, links, mailtos, jsonLd, meta };
}

/** Recover the real local part when the match ran backwards into adjacent
 * text.
 *
 * Page text is whitespace-collapsed before matching, so on a staff card that
 * renders as "Phone 734-487-8172  ekido@emich.edu" the greedy local-part
 * pattern swallows the phone number and yields
 * `phone734.487.8172ekido@emich.edu` — an address that does not exist and
 * would hard-bounce. Eastern Michigan produced 238 contacts this way and a
 * third of them were malformed.
 *
 * A run of 3+ digits never appears mid-local-part in practice, but trailing
 * digits are ordinary (`mmccar33`, `adamsw1`). So: split on the LAST run of
 * 3+ digits and keep the tail, but only when the tail is itself a plausible
 * local part. If nothing usable follows the digits, the match is junk and is
 * dropped rather than guessed at. */
export function recoverLocalpart(raw: string): string | null {
  const lp = raw.toLowerCase();
  if (!lp) return null;
  if (!/\d{3,}/.test(lp)) return lp;

  // TRAILING digits are an ordinary institutional ID — Wayne State issues
  // `bb4184`, Henry Ford `raali20196`. Only a digit run with text AFTER it
  // indicates the match ran backwards through a phone number into the real
  // address. Getting this wrong in the other direction deletes real people,
  // which the first version of this function did.
  const tail = lp.split(/\d{3,}/).pop() ?? "";
  const cleaned = tail.replace(/^[._%+-]+/, "");
  if (!cleaned) return /^[a-z]/.test(lp) ? lp : null;

  // A real local part starts with a letter and is more than one character.
  if (!/^[a-z][a-z0-9._%+-]*$/.test(cleaned) || cleaned.length < 2) return null;
  return cleaned;
}

/** De-obfuscate common "name [at] domain [dot] tld" patterns in page text. */
export function findObfuscatedEmails(text: string): string[] {
  const out = new Set<string>();
  const re =
    /([a-z0-9._%+-]+)\s*(?:\[at\]|\(at\)|\bat\b|@)\s*([a-z0-9.-]+)\s*(?:\[dot\]|\(dot\)|\bdot\b|\.)\s*(edu|org|com|net|us|k12[.\w]*)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const local = recoverLocalpart(m[1]);
    if (!local || local.length > 40) continue;
    const email = `${local}@${m[2].replace(/\s+/g, "")}.${m[3]}`.toLowerCase();
    if (/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) out.add(email);
  }
  return Array.from(out);
}
