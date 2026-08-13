/** Generic, vertical-agnostic business discovery from OpenStreetMap.
 *
 * This is the business-world equivalent of nces.ts (the IPEDS directory):
 * FREE, no API key, public data the customer's own box fetches itself. It
 * turns a pack's discoveryHints.searchTerms into real candidate businesses —
 * name + website + place — so ANY vertical (freight, roofers, gyms, clinics)
 * can be hunted with zero per-customer keys and nothing to pay for. That is
 * the whole point: the box discovers, the customer owns it.
 *
 * Source: the public Overpass API over OSM. We ask for named features that
 * (a) sit inside the target territory (an ISO3166-2 subdivision like US-WI /
 * DE-BY, or a whole ISO3166-1 country like DE), (b) carry a website tag, and
 * (c) whose name matches one of the vertical's keywords. Overpass is an
 * unowned public endpoint (like the league feeds), so every failure path
 * degrades to an empty result with a reason — it never throws into the
 * pipeline. */
import { fetchPublic } from "@/lib/net-guard";
import { parseTerritoryCode, type ParsedTerritoryCode } from "@/territory";

/** Free public Overpass mirrors — no key, fair-use rate limited (one query
 * per daily sweep is well within it). We try them in order: the public
 * servers get busy and return a dispatcher timeout, so a second mirror is
 * the difference between "found clients" and "nothing today". A customer who
 * wants total independence can point OVERPASS_URL at their own extract. */
const OVERPASS_MIRRORS = [
  process.env.OVERPASS_URL,
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  // Non-central-EU mirrors: the three above are DE/DE/AT-hosted and share
  // their busiest hours (European midday). Geographic spread decorrelates
  // "every mirror is busy" from the clock.
  "https://overpass.osm.ch/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
].filter((u): u is string => !!u);

/** One extra sweep over the mirror list after a full miss, with a randomized
 * pause so a synchronized load spike (all mirrors busy at European noon) gets
 * a second chance a minute later. Zero cost when any mirror answers. */
const MIRROR_PASSES = 2;
const RETRY_PAUSE_MS: [number, number] = [30_000, 90_000];

export interface BusinessCandidate {
  name: string;
  websiteUrl: string;
  city: string | null;
  state: string | null;
  /** ISO3166-1 alpha-2, from the territory code's country part or the
   * feature's own addr:country tag. Null only for a whole-US fallback hunt
   * whose features carry no country tag — callers may treat null as US. */
  country: string | null;
}

export interface BusinessDiscovery {
  candidates: BusinessCandidate[];
  /** Human-readable health line for the activity feed / Settings → Discovery. */
  health: string;
  problems: string[];
  /** False when the hunt could not run (no valid categories, every mirror
   * down) — zero candidates then means "we do not know", not "quiet day",
   * and Settings → Discovery must show it as broken, not as empty. */
  ok: boolean;
}

/** Parse an OSM category selector "shop=car_repair" into {key,value}. A bare
 * key ("office") matches any value. Values/keys are validated to letters,
 * digits and underscore so they cannot inject Overpass QL. Returns null for
 * anything malformed. */
export function parseCategory(selector: string): { key: string; value: string | null } | null {
  const [rawKey, rawValue] = selector.split("=");
  const key = (rawKey ?? "").trim();
  if (!/^[a-z_][a-z0-9_]*$/i.test(key)) return null;
  if (rawValue === undefined) return { key, value: null };
  const value = rawValue.trim();
  if (!/^[a-z0-9_]+$/i.test(value)) return null;
  return { key, value };
}

/** The Overpass area clause for a parsed territory. Exported (pure, offline)
 * so tests can pin the exact QL emitted per territory kind:
 *
 * - subdivision -> `area["ISO3166-2"="US-WI"]->.a;`
 * - country     -> `area["ISO3166-1"="DE"][admin_level=2]->.a;`
 * - null        -> whole-US fallback (legacy behavior). */
export function territoryAreaClause(territory: ParsedTerritoryCode | null): string {
  if (territory === null) return `area["ISO3166-1"="US"][admin_level=2]->.a;`;
  if (territory.kind === "subdivision") {
    return `area["ISO3166-2"="${territory.country}-${territory.subdivision}"]->.a;`;
  }
  return `area["ISO3166-1"="${territory.country}"][admin_level=2]->.a;`;
}

/** Build the category union. Each valid category contributes two clauses —
 * `website` and `contact:website` — so we only surface businesses we can
 * actually crawl. Category tags are indexed, which is what makes this fast
 * and reliable (name-regex over a whole territory is neither). */
function buildQuery(
  categories: string[],
  territory: ParsedTerritoryCode | null,
  limit: number,
): { query: string; used: number } {
  const area = territoryAreaClause(territory);
  const cap = Math.max(1, Math.min(limit, 400));
  const clauses: string[] = [];
  let used = 0;
  for (const sel of categories) {
    const c = parseCategory(sel);
    if (!c) continue;
    used++;
    const tag = c.value === null ? `["${c.key}"]` : `["${c.key}"="${c.value}"]`;
    clauses.push(`  nw(area.a)${tag}["website"];`);
    clauses.push(`  nw(area.a)${tag}["contact:website"];`);
  }
  const query = [
    // 120s: broad corporate categories (office=company across a whole state)
    // are heavier than shop scans — 70s was observed timing out on every
    // mirror while the same query at 120s succeeded (Vectary round 3).
    "[out:json][timeout:120];",
    area,
    "(",
    ...clauses,
    ");",
    `out center tags ${cap};`,
  ].join("\n");
  return { query, used };
}

interface OverpassElement {
  tags?: Record<string, string>;
}

/** A `brand`/`brand:wikidata` tag marks a chain or franchise OUTLET — a Best
 * Buy branch, a Trek store — mapped as one of hundreds of identical locations.
 * The outlet is never the account: it can't buy anything, its corporation
 * can, and the corporation is not reachable through a store-locator URL. This
 * holds for every vertical, so it is an engine rule, not a pack option. */
export function isChainOutlet(tags: Record<string, string>): boolean {
  return Boolean(tags.brand?.trim() || tags["brand:wikidata"]?.trim());
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function normalizeUrl(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  const withProto = /^https?:\/\//i.test(v) ? v : `https://${v}`;
  try {
    const u = new URL(withProto);
    if (!u.hostname.includes(".")) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** Hunt real businesses for a vertical from OSM by category. Never throws — a
 * bad network day yields { candidates: [], health, problems } so the sweep
 * survives. `categories` are OSM key=value selectors ("shop=car_repair").
 *
 * `opts.territory` is a canonical territory code ("US-WI", "DE-BY", "DE" —
 * see src/territory.ts's grammar). `opts.state` is the legacy alias meaning
 * `US-<state>` and only applies when `territory` is absent. An unparseable
 * code degrades to the whole-US area with a problem note rather than
 * failing the sweep. */
export async function discoverBusinesses(
  categories: string[],
  opts: { territory?: string | null; state?: string | null; limit?: number } = {},
): Promise<BusinessDiscovery> {
  const problems: string[] = [];
  const limit = opts.limit ?? 200;
  const requested =
    opts.territory ?? (opts.state ? `US-${opts.state.trim().toUpperCase()}` : null);
  let territory: ParsedTerritoryCode | null = null;
  if (requested !== null) {
    territory = parseTerritoryCode(requested);
    if (territory === null) {
      problems.push(`unparseable territory code "${requested}" — hunting the whole US instead`);
    }
  }
  const { query, used } = buildQuery(categories, territory, limit);
  if (used === 0) {
    return {
      candidates: [],
      health: "no valid OSM categories — set what this vertical hunts in the pack",
      problems: [...problems, `no parseable categories in [${categories.join(", ")}]`],
      ok: false,
    };
  }

  // Try each free mirror until one returns parseable data. Public Overpass
  // servers frequently answer "Dispatcher ... timeout. The server is probably
  // too busy" as an HTML body — treat that as a miss and roll to the next
  // mirror rather than failing the sweep. A daily hunt must never hang, so
  // each attempt has a hard client budget. After a full miss, one jittered
  // pause and one more sweep — synchronized busy-hours pass quickly.
  let elements: OverpassElement[] | null = null;
  for (let pass = 0; pass < MIRROR_PASSES && elements === null; pass++) {
    if (pass > 0) {
      const [lo, hi] = RETRY_PAUSE_MS;
      await new Promise((r) => setTimeout(r, lo + Math.random() * (hi - lo)));
    }
    for (const url of OVERPASS_MIRRORS) {
      const ac = new AbortController();
      // Client budget must outlast the server-side [timeout:120] above, or we
      // abort queries the mirror was about to answer.
      const timer = setTimeout(() => ac.abort(), 130_000);
      try {
        const res = await fetchPublic(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            // Overpass mirrors 406 requests that lack a UA / Accept.
            "User-Agent": "Pursenda-CRM/1.0 (self-hosted business discovery)",
            Accept: "application/json",
          },
          body: `data=${encodeURIComponent(query)}`,
          signal: ac.signal,
        });
        if (!res.ok) {
          problems.push(`${hostOf(url)} http ${res.status}`);
          continue;
        }
        const body = await res.text();
        const parsed = JSON.parse(body) as { elements?: OverpassElement[]; remark?: string };
        // A `remark` is the server saying the query was cut short (its own
        // timeout or memory limit) — with zero elements that is a FAILED hunt
        // wearing a 200 status, not a quiet day. Observed live: the primary
        // mirror aborted at our client budget, the fallback answered instantly
        // with `elements: []` plus a timeout remark, and the sweep reported
        // "OK — 0 businesses" for a state with hundreds. Roll to the next
        // mirror instead. A remark WITH elements is a truncated-but-real
        // result: keep it, but say so.
        if (parsed.remark && (parsed.elements ?? []).length === 0) {
          problems.push(`${hostOf(url)}: ${parsed.remark.slice(0, 120)}`);
          continue;
        }
        if (parsed.remark) problems.push(`${hostOf(url)} (partial): ${parsed.remark.slice(0, 120)}`);
        elements = parsed.elements ?? [];
        break;
      } catch (err) {
        const aborted = err instanceof Error && err.name === "AbortError";
        problems.push(`${hostOf(url)}: ${aborted ? "timeout (busy)" : "unreachable/non-JSON"}`);
      } finally {
        clearTimeout(timer);
      }
    }
  }

  if (elements === null) {
    return {
      candidates: [],
      health: `every Overpass mirror was busy or unreachable (${problems.length} tried)`,
      problems,
      ok: false,
    };
  }

  const seen = new Set<string>();
  const candidates: BusinessCandidate[] = [];
  for (const el of elements) {
    const t = el.tags;
    if (!t) continue;
    if (isChainOutlet(t)) continue;
    const name = t.name?.trim();
    const site = t.website ?? t["contact:website"];
    if (!name || !site) continue;
    const url = normalizeUrl(site);
    if (!url) continue;
    const key = url.replace(/\/+$/, "").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    // addr:country is usually already ISO alpha-2; anything else (a full
    // country name, a typo) is dropped rather than stored dirty.
    const tagCountry = t["addr:country"]?.trim().toUpperCase();
    candidates.push({
      name,
      websiteUrl: url,
      city: t["addr:city"]?.trim() || null,
      state: t["addr:state"]?.trim() || territory?.subdivision || null,
      country:
        territory?.country ?? (tagCountry && /^[A-Z]{2}$/.test(tagCountry) ? tagCountry : null),
    });
  }

  return {
    candidates,
    health: `Overpass OK — ${candidates.length} named business(es) with a website`,
    problems,
    ok: true,
  };
}
