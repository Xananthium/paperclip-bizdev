/** Turn something JC FOUND into a filled-in event form.
 *
 * The events he works are not in any feed — he finds them live: a track's
 * calendar page, a league schedule, a Facebook post, a flyer someone handed
 * him. So the front door has to accept what he actually has, which is a URL
 * or a block of pasted text, and do the reading itself.
 *
 * Three sources, best first:
 *
 *  1. **schema.org JSON-LD** (`parseEventJsonLd`). Real event sites publish
 *     `Event` objects with name, startDate, endDate, location and — the
 *     reason this matters here — `sponsor`. Nothing is guessed; the site
 *     told us. This is why `extractPage` now keeps `<script type=
 *     "application/ld+json">` instead of stripping it.
 *  2. **Page structure** (`parseSponsorSections`, `parseEventFromPage`).
 *     Sponsor logos live under a "Sponsors" / "Our Partners" heading, so the
 *     heading's container is the thing to read — not the flat page text,
 *     where a logo is just a stray word.
 *  3. **Free text** (`parseEventFromText`). For a Facebook post or a flyer
 *     retyped into the box. Weakest, and says so.
 *
 * EVERYTHING HERE IS A SUGGESTION. Nothing writes an event; the route hands
 * the result back to the form for a person to correct and submit. A field we
 * could not read is left null rather than filled with a plausible guess —
 * a wrong date on an event is worse than an empty one, because JC will not
 * re-check a box that already looks answered.
 */
import * as cheerio from "cheerio";
import { extractPage } from "@/crawler/extract";

export interface CapturedSponsor {
  name: string;
  /** The sponsor's own site, when the logo/name was a link. This is what
   * makes a sponsor researchable later — it is the domain we would crawl. */
  url: string | null;
  /** Where this came from, kept so the UI can show it and a person can
   * judge it. */
  via: "jsonld" | "section" | "text";
}

export interface CapturedEvent {
  name: string | null;
  /** YYYY-MM-DD, or null. Never a guess — see `toDateOnly`. */
  eventDate: string | null;
  endDate: string | null;
  venue: string | null;
  city: string | null;
  state: string | null;
  organizer: string | null;
  url: string | null;
  contactEmail: string | null;
  sponsors: CapturedSponsor[];
  /** Which reader produced the bulk of this. Shown to the operator. */
  via: "jsonld" | "page" | "text";
  /** Plain-language things the operator should know — "no date found",
   * "sponsor logos had no links". */
  warnings: string[];
}

const EMPTY: CapturedEvent = {
  name: null,
  eventDate: null,
  endDate: null,
  venue: null,
  city: null,
  state: null,
  organizer: null,
  url: null,
  contactEmail: null,
  sponsors: [],
  via: "page",
  warnings: [],
};

// ---------------------------------------------------------------------------
// dates
// ---------------------------------------------------------------------------

/** ISO-ish timestamp → `YYYY-MM-DD`, WITHOUT going through Date.
 *
 * `new Date("2026-08-15T09:00:00-05:00").toISOString()` is 2026-08-15T14:00Z
 * here but would be the 16th for an evening event in a western timezone —
 * the day shifts under the server's clock. The date is already in the
 * string; take it literally. */
export function toDateOnly(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d] = m;
  const month = Number(mo);
  const day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${y}-${mo}-${d}`;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function iso(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Pull a date — and a range end, when written as one — out of prose.
 *
 * Handles the three shapes that actually turn up on flyers and posts:
 *   "August 15, 2026"        "Aug 15-17, 2026"        "8/15/2026"
 *
 * A bare "August 15" with no year is deliberately NOT accepted: the year
 * would have to be invented, and an event silently filed 12 months out is
 * the kind of error nobody catches until the date has passed. */
export function parseDatesFromText(
  text: string,
  today = new Date(),
): { start: string | null; end: string | null; stale: boolean } {
  const t = text.replace(/\s+/g, " ");
  const hits: { start: string; end: string | null }[] = [];

  // "August 15-17, 2026" / "Aug 15 – 17, 2026" / "August 15, 2026"
  const named =
    /\b(jan|feb|mar|apr|may|jun|jul|aug|sept|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:\s*(?:[-–—]|to|through)\s*(\d{1,2}))?(?:st|nd|rd|th)?,?\s+(\d{4})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = named.exec(t)) !== null) {
    const month = MONTHS[m[1].toLowerCase()];
    const year = Number(m[4]);
    const start = iso(year, month, Number(m[2]));
    const end = m[3] ? iso(year, month, Number(m[3])) : null;
    // A range that runs backwards ("17-15") is a misread, not a range.
    if (start) hits.push({ start, end: end && end > start ? end : null });
  }

  const numeric = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g;
  while ((m = numeric.exec(t)) !== null) {
    const start = iso(Number(m[3]), Number(m[1]), Number(m[2]));
    if (start) hits.push({ start, end: null });
  }

  const isoLike = /\b(\d{4}-\d{2}-\d{2})\b/g;
  while ((m = isoLike.exec(t)) !== null) {
    const start = toDateOnly(m[1]);
    if (start) hits.push({ start, end: null });
  }

  if (hits.length === 0) return { start: null, end: null, stale: false };

  // Prefer the soonest date that has not already passed.
  //
  // Real pages carry other dates — a copyright line, a news item, an
  // archived result. Road America's calendar handed back 2020-01-13 on the
  // first pass, which looks like an answer and is not one. JC captures
  // events he is going to work, so a date in the past is the wrong pick
  // even when it is the first one on the page. If EVERY date found is
  // past, the earliest is returned and `stale` says not to trust it.
  const todayIso = toDateOnly(today.toISOString())!;
  const upcoming = hits.filter((h) => h.start >= todayIso).sort((a, b) => a.start.localeCompare(b.start));
  if (upcoming.length > 0) return { ...upcoming[0], stale: false };
  const earliest = hits.sort((a, b) => b.start.localeCompare(a.start))[0];
  return { ...earliest, stale: true };
}

// ---------------------------------------------------------------------------
// JSON-LD
// ---------------------------------------------------------------------------

type Node = Record<string, unknown>;

function isNode(v: unknown): v is Node {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Walk arrays, `@graph` containers and nested objects into a flat node list.
 * Real pages nest an Event inside a `@graph` inside an array often enough
 * that a top-level-only reader finds nothing on half of them. */
export function flattenJsonLd(blocks: unknown[]): Node[] {
  const out: Node[] = [];
  const seen = new Set<unknown>();
  const walk = (v: unknown, depth: number) => {
    if (depth > 8 || v === null || typeof v !== "object") return;
    if (seen.has(v)) return; // self-referential @graph
    seen.add(v);
    if (Array.isArray(v)) {
      for (const item of v) walk(item, depth + 1);
      return;
    }
    const node = v as Node;
    out.push(node);
    for (const value of Object.values(node)) {
      if (value !== null && typeof value === "object") walk(value, depth + 1);
    }
  };
  for (const b of blocks) walk(b, 0);
  return out;
}

function typesOf(node: Node): string[] {
  const t = node["@type"];
  const raw = Array.isArray(t) ? t : [t];
  return raw.filter((x): x is string => typeof x === "string").map((x) => x.split("/").pop() ?? x);
}

/** schema.org Event subtypes that do not end in "Event". */
const EVENT_TYPES = new Set(["Festival", "SportsEvent", "ExhibitionEvent"]);

export function isEventNode(node: Node): boolean {
  return typesOf(node).some((t) => t.endsWith("Event") || EVENT_TYPES.has(t));
}

function textOf(v: unknown): string | null {
  if (typeof v === "string") return v.trim() || null;
  if (Array.isArray(v)) {
    for (const item of v) {
      const s = textOf(item);
      if (s) return s;
    }
    return null;
  }
  if (isNode(v)) return textOf(v.name) ?? textOf(v.legalName);
  return null;
}

function sponsorsFrom(v: unknown): CapturedSponsor[] {
  const items = Array.isArray(v) ? v : [v];
  const out: CapturedSponsor[] = [];
  for (const item of items) {
    const name = textOf(item);
    if (!name) continue;
    const url = isNode(item) ? (typeof item.url === "string" ? item.url : null) : null;
    out.push({ name, url, via: "jsonld" });
  }
  return out;
}

/** Read the first Event node in the page's JSON-LD. Returns null when the
 * page has none — which is the signal to fall back to page structure. */
export function parseEventJsonLd(blocks: unknown[]): CapturedEvent | null {
  const node = flattenJsonLd(blocks).find(isEventNode);
  if (!node) return null;

  const location = node.location;
  const locNode = Array.isArray(location) ? location.find(isNode) : location;
  const address = isNode(locNode) ? locNode.address : undefined;
  const addrNode = isNode(address) ? address : undefined;

  const start = toDateOnly(node.startDate);
  const end = toDateOnly(node.endDate);

  const warnings: string[] = [];
  if (!start) warnings.push("The page's event data had no usable start date.");

  return {
    ...EMPTY,
    via: "jsonld",
    name: textOf(node.name),
    eventDate: start,
    // A single-day event often repeats startDate in endDate; that is not a
    // range, and storing it would render as "15th–15th".
    endDate: end && start && end > start ? end : null,
    venue: isNode(locNode) ? textOf(locNode.name) : textOf(location),
    city: addrNode ? textOf(addrNode.addressLocality) : null,
    state: addrNode ? textOf(addrNode.addressRegion) : null,
    organizer: textOf(node.organizer) ?? textOf(node.performer),
    url: typeof node.url === "string" ? node.url : null,
    contactEmail: typeof node.email === "string" ? node.email.toLowerCase() : null,
    sponsors: [...sponsorsFrom(node.sponsor), ...sponsorsFrom(node.funder)],
    warnings,
  };
}

// ---------------------------------------------------------------------------
// page structure
// ---------------------------------------------------------------------------

const SPONSOR_HEADING = /\b(sponsors?|partners?|presented by|supported by|our (?:sponsors|partners))\b/i;

/** Link labels that are page furniture, not a company. Same lesson as the
 * contact blocklist: "Read more" became a contact once already. */
const NOT_A_SPONSOR =
  /^(more|read more|learn more|click here|here|home|back|next|previous|view all|see all|contact|contact us|about|about us|register|sign up|sign-up|subscribe|tickets|buy tickets|donate|apply|menu|share|social share options|email|photo|logo|image|shop|store|watch|listen|news|gallery|photos|videos|faq|map|directions|hotels|camping|careers|jobs|privacy policy|terms)$/i;

/** Labels that are a call to action wearing a noun: "EVENT INFO",
 * "2026 Drag Strip Schedule", "Holiday Bracket Results". Every one of these
 * came back as a "sponsor" on WWT Raceway's first real capture. */
const CTA_TAIL = /\b(info|tickets|results|schedule|standings|entry|entries|registration)$/i;

/** Hosts that appear in every sponsor block and are never the sponsor. */
const SOCIAL_HOSTS =
  /(^|\.)(facebook|twitter|x|instagram|youtube|tiktok|linkedin|pinterest|threads|snapchat)\.(com|co)$/i;

/** Host without the `www.` — enough to tell "the venue's own site" from
 * "somewhere else", which is all this file asks of it. */
function registrableHost(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

function cleanSponsorName(raw: string): string | null {
  const name = raw
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[|•·\-–—]+|[|•·\-–—]+$/g, "")
    // A trailing full stop is the end of the sentence the name was lifted
    // out of. Dropping one from "Acme Inc." costs nothing; keeping one on
    // "Apex Motorsports." makes the same sponsor look like two.
    .replace(/[.,;:]+$/, "")
    // Sponsor walls label their images "Pepsi Logo", "Domino's Pizza logo".
    // The word is the alt text's, not the company's.
    .replace(/\s+logo$/i, "")
    .trim();
  if (name.length < 2 || name.length > 80) return null;
  if (NOT_A_SPONSOR.test(name)) return null;
  if (CTA_TAIL.test(name)) return null;
  // A whole sentence is a caption, not a sponsor name.
  if (name.split(" ").length > 8) return null;
  return name;
}

/** Collect sponsors from the containers that a sponsor/partner heading
 * introduces.
 *
 * Reading structure rather than text is the whole point: on a flat-text page
 * the word "Sponsors" is followed by a run of company names with nothing to
 * say where the list stops. In the DOM the heading has a container, and the
 * container has the logos. */
export function parseSponsorSections(html: string, baseUrl: string): CapturedSponsor[] {
  const $ = cheerio.load(html);
  const found = new Map<string, CapturedSponsor>();
  const ownSite = registrableHost(baseUrl);

  const add = (name: string | null, href: string | undefined, fromAlt = false) => {
    // "XPEL Grand Prix Presented by AMR" is a RACE, not a sponsor — Road
    // America's page is full of them. The sponsor is the part after
    // "presented by"; keeping the whole label would file the event's own
    // name as a company.
    if (name && /\b(presented|sponsored|powered|supported)\s+by\b/i.test(name)) {
      for (const s of parsePresentedBy(name)) {
        const k = s.name.toLowerCase();
        if (!found.has(k)) found.set(k, { ...s, via: "section" });
      }
      return;
    }
    const clean = name ? cleanSponsorName(name) : null;
    if (!clean) return;
    let url: string | null = null;
    if (href) {
      try {
        const abs = new URL(href, baseUrl);
        if (abs.protocol === "http:" || abs.protocol === "https:") {
          if (SOCIAL_HOSTS.test(abs.hostname.replace(/^www\./, ""))) return;
          // A TEXT link back into the same site is the venue's own
          // navigation — "Drag Strip", "Oval Track", "MORE INFO". A sponsor
          // points at the sponsor's site, and that link is the whole reason
          // the row is worth keeping. A LOGO is different: sponsor walls do
          // sometimes route a logo through an internal landing page, and the
          // alt text still names a real company, so those stay.
          if (!fromAlt && ownSite && registrableHost(abs.href) === ownSite) return;
          abs.hash = "";
          url = abs.toString();
        }
      } catch {
        // unusable href — keep the name, drop the link
      }
    }
    const key = clean.toLowerCase();
    const existing = found.get(key);
    // Prefer the occurrence that carries a link — that is the researchable one.
    if (!existing || (!existing.url && url)) {
      found.set(key, { name: clean, url, via: "section" });
    }
  };

  // Candidate containers are MARKED rather than collected into a Set: the
  // parse tree is a throwaway, marking de-duplicates naturally (a block
  // reached twice carries one attribute), and it keeps document order.
  const MARK = "data-sponsor-scan";

  $(
    "h1, h2, h3, h4, h5, h6, legend, [class*='sponsor' i], [id*='sponsor' i], [class*='partner' i], [id*='partner' i]",
  ).each((_, el) => {
    const tag = (el as { tagName?: string }).tagName ?? "";
    if (/^h[1-6]$|^legend$/i.test(tag)) {
      if (!SPONSOR_HEADING.test($(el).text())) return;
      // The heading itself holds no logos — its parent block does, and some
      // sites put the list in the heading's next sibling instead.
      $(el).parent().attr(MARK, "1");
      $(el).next().attr(MARK, "1");
      return;
    }
    $(el).attr(MARK, "1");
  });

  $(`[${MARK}]`).each((_, container) => {
    const $c = $(container);
    // A sponsor block that swallowed the whole page is a class name on
    // <body> or a wrapper — reading it would harvest the entire nav.
    if ($c.find("a").length > 120) return;
    $c.find("a[href]").each((_, a) => {
      const href = $(a).attr("href");
      if (!href || href.startsWith("#") || href.toLowerCase().startsWith("mailto:")) return;
      const label = $(a).text().replace(/\s+/g, " ").trim();
      const alts = $(a)
        .find("img[alt]")
        .map((_, img) => $(img).attr("alt")?.trim() ?? "")
        .get()
        .filter(Boolean);

      // A carousel slide can wrap SEVERAL logos in one anchor. Handing them
      // all that anchor's href gave Sherwin Williams the cancer centre's
      // domain — a name paired with the wrong company, which is worse than
      // no link at all, because Stage 4 would go and crawl it. Keep the
      // names, drop the ambiguous link.
      if (alts.length > 1) {
        for (const alt of alts) add(alt, undefined, true);
        return;
      }

      const alt = alts[0];
      const title = $(a).attr("title")?.trim();
      add(label || alt || title || null, href, !label && Boolean(alt));
    });
    // Logos with no link at all still name the sponsor.
    $c.find("img[alt]").each((_, img) => {
      if ($(img).closest("a").length > 0) return;
      add($(img).attr("alt")?.trim() ?? null, undefined, true);
    });
  });

  return [...found.values()];
}

/** "Presented by Acme Racing" — the one-sponsor case, written in prose. */
export function parsePresentedBy(text: string): CapturedSponsor[] {
  const out: CapturedSponsor[] = [];
  // Case is spelled out rather than using the `i` flag on purpose: `i` would
  // also loosen the `[A-Z]` in the capture group, and "presented by the
  // track officials" would then be filed as a company. Flyers write
  // "Presented by"; the pattern has to take both.
  const re =
    /\b(?:[Pp]resented|[Ss]ponsored|[Pp]owered|[Ss]upported)\s+[Bb]y:?\s+([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,4})/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const name = cleanSponsorName(m[1]);
    if (name) out.push({ name, url: null, via: "text" });
  }
  return out;
}

/** Strip the site's own name off the end (or front) of a page title.
 *
 * "Events - Road America" is the site announcing itself, not an event named
 * after the track. Splitting on every separator would truncate a real name
 * ("Summer Shootout - Round 3"), so the trailing part is only removed when
 * it IS the site name — taken from `og:site_name` or the hostname. */
export function trimSiteName(title: string, siteName: string | null): string | null {
  const parts = title.split(/\s+[|–—]\s+|\s+-\s+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  // Compare with spacing and punctuation removed, so the hostname fallback
  // ("roadamerica") still recognises the title's "Road America".
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const site = norm(siteName ?? "");
  const kept = site ? parts.filter((p) => norm(p) !== site) : parts;
  // Nothing matched the site name, so every separator here belongs to the
  // event's own name ("Summer Shootout - Round 3"). Leave it whole.
  if (kept.length === parts.length) return title.trim() || null;
  if (kept.length === 0) return parts[0];
  return kept.join(" - ").trim();
}

/** Heuristic read of an event page with no JSON-LD. */
export function parseEventFromPage(
  page: { title: string; text: string; mailtos: { email: string }[] },
  url: string,
  siteName: string | null = null,
): CapturedEvent {
  const { start, end, stale } = parseDatesFromText(page.text);
  const warnings: string[] = [];
  if (!start) warnings.push("No date found on the page — enter it by hand.");
  else if (stale) {
    warnings.push(
      `The only date on the page (${start}) has already passed — it may belong to something else. Check it.`,
    );
  }

  const place = /\b([A-Z][a-zA-Z.\- ]{2,30}),\s*([A-Z]{2})\b/.exec(page.text);

  return {
    ...EMPTY,
    via: "page",
    name: trimSiteName(page.title, siteName) || page.title.trim() || null,
    eventDate: start,
    endDate: end,
    city: place ? place[1].trim() : null,
    state: place ? place[2] : null,
    url,
    contactEmail: page.mailtos[0]?.email ?? null,
    sponsors: parsePresentedBy(page.text),
    warnings,
  };
}

/** Read a pasted block — a Facebook post, an email, a retyped flyer. */
export function parseEventFromText(text: string): CapturedEvent {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const flat = text.replace(/\s+/g, " ");
  const { start, end, stale } = parseDatesFromText(flat);

  const warnings: string[] = [];
  if (!start) warnings.push("No date found in that text — enter it by hand.");
  else if (stale) warnings.push(`The date found (${start}) has already passed — check it.`);

  const place = /\b([A-Z][a-zA-Z.\- ]{2,30}),\s*([A-Z]{2})\b/.exec(flat);
  const email = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.exec(flat);
  const link = /https?:\/\/[^\s)<>"']+/i.exec(flat);

  // The first line of a post or flyer is the event's name far more often
  // than not; anything longer than a headline is a paragraph, so leave it
  // for the operator rather than pasting a sentence into the name field.
  const first = lines[0] ?? "";
  const name = first.length > 0 && first.length <= 120 ? first : null;
  if (!name) warnings.push("Couldn't tell which line was the event name.");

  return {
    ...EMPTY,
    via: "text",
    name,
    eventDate: start,
    endDate: end,
    city: place ? place[1].trim() : null,
    state: place ? place[2] : null,
    url: link ? link[0] : null,
    contactEmail: email ? email[0].toLowerCase() : null,
    sponsors: parsePresentedBy(flat),
    warnings,
  };
}

/** The site's own name, for telling it apart from the event's name in a
 * page title. `og:site_name` when the page publishes it, otherwise the
 * registrable-ish hostname ("roadamerica" from www.roadamerica.com), which
 * is enough to recognise it inside a title. */
export function readSiteName(html: string, url: string): string | null {
  const $ = cheerio.load(html);
  const og = $('meta[property="og:site_name"]').attr("content")?.trim();
  if (og) return og;
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return host.split(".")[0] || null;
  } catch {
    return null;
  }
}

/** Merge sponsor lists, best source first, de-duplicated by name. */
export function mergeSponsors(...lists: CapturedSponsor[][]): CapturedSponsor[] {
  const out = new Map<string, CapturedSponsor>();
  for (const list of lists) {
    for (const s of list) {
      const key = s.name.toLowerCase();
      const existing = out.get(key);
      if (!existing) out.set(key, s);
      else if (!existing.url && s.url) out.set(key, { ...existing, url: s.url });
    }
  }
  return [...out.values()];
}

/** The whole read of one fetched page: JSON-LD if it is there, page
 * structure otherwise, and sponsors from both. */
export function captureFromHtml(html: string, url: string): CapturedEvent {
  const page = extractPage(html, url);
  const structural = parseSponsorSections(html, url);
  const fromJsonLd = parseEventJsonLd(page.jsonLd);
  const siteName = readSiteName(html, url);
  const heuristicRead = () => parseEventFromPage(page, url, siteName);

  if (fromJsonLd) {
    const sponsors = mergeSponsors(fromJsonLd.sponsors, structural, parsePresentedBy(page.text));
    return {
      ...fromJsonLd,
      // JSON-LD's own `url` is sometimes a canonical elsewhere; what JC
      // pasted is what he wants on the record.
      url: fromJsonLd.url ?? url,
      // Fall back to the page's read for anything the markup omitted.
      ...fillGaps(fromJsonLd, heuristicRead()),
      sponsors,
      warnings: sponsors.length === 0
        ? [...fromJsonLd.warnings, "No sponsors listed on this page."]
        : fromJsonLd.warnings,
    };
  }

  const heuristic = heuristicRead();

  const sponsors = mergeSponsors(structural, heuristic.sponsors);
  return {
    ...heuristic,
    sponsors,
    warnings: sponsors.length === 0
      ? [...heuristic.warnings, "No sponsors listed on this page."]
      : heuristic.warnings,
  };
}

/** Take `fallback`'s value only where `primary` has none. */
function fillGaps(primary: CapturedEvent, fallback: CapturedEvent): Partial<CapturedEvent> {
  const keys = ["name", "eventDate", "endDate", "venue", "city", "state", "organizer", "contactEmail"] as const;
  const out: Partial<CapturedEvent> = {};
  for (const k of keys) {
    if (primary[k] == null && fallback[k] != null) out[k] = fallback[k];
  }
  return out;
}
