/** Pure territory logic. No DB imports, no side effects.
 *
 * Two generations of tenant territory config live side by side (both in
 * `tenants.settings`, see src/db/schema/core.ts):
 *
 * - LEGACY `territoryStates`: bare 2-letter US state codes ("WI" ≡ US-WI).
 * - CANONICAL `territoryCodes`: hyphenated = ISO3166-2 subdivision
 *   ("US-WI", "DE-BY"); bare 2-letter = ISO3166-1 country ("DE", "GB").
 *   A bare "DE" HERE is Germany — Delaware must be written "US-DE".
 *
 * `resolveTenantTerritory` collapses both into one canonical list. Either
 * being absent/empty means "everywhere": every place (and every school with
 * no location on file) is in-territory.
 */

export interface UsState {
  code: string;
  name: string;
}

export const US_STATES: readonly UsState[] = [
  { code: "AL", name: "Alabama" },
  { code: "AK", name: "Alaska" },
  { code: "AZ", name: "Arizona" },
  { code: "AR", name: "Arkansas" },
  { code: "CA", name: "California" },
  { code: "CO", name: "Colorado" },
  { code: "CT", name: "Connecticut" },
  { code: "DE", name: "Delaware" },
  { code: "DC", name: "District of Columbia" },
  { code: "FL", name: "Florida" },
  { code: "GA", name: "Georgia" },
  { code: "HI", name: "Hawaii" },
  { code: "ID", name: "Idaho" },
  { code: "IL", name: "Illinois" },
  { code: "IN", name: "Indiana" },
  { code: "IA", name: "Iowa" },
  { code: "KS", name: "Kansas" },
  { code: "KY", name: "Kentucky" },
  { code: "LA", name: "Louisiana" },
  { code: "ME", name: "Maine" },
  { code: "MD", name: "Maryland" },
  { code: "MA", name: "Massachusetts" },
  { code: "MI", name: "Michigan" },
  { code: "MN", name: "Minnesota" },
  { code: "MS", name: "Mississippi" },
  { code: "MO", name: "Missouri" },
  { code: "MT", name: "Montana" },
  { code: "NE", name: "Nebraska" },
  { code: "NV", name: "Nevada" },
  { code: "NH", name: "New Hampshire" },
  { code: "NJ", name: "New Jersey" },
  { code: "NM", name: "New Mexico" },
  { code: "NY", name: "New York" },
  { code: "NC", name: "North Carolina" },
  { code: "ND", name: "North Dakota" },
  { code: "OH", name: "Ohio" },
  { code: "OK", name: "Oklahoma" },
  { code: "OR", name: "Oregon" },
  { code: "PA", name: "Pennsylvania" },
  { code: "RI", name: "Rhode Island" },
  { code: "SC", name: "South Carolina" },
  { code: "SD", name: "South Dakota" },
  { code: "TN", name: "Tennessee" },
  { code: "TX", name: "Texas" },
  { code: "UT", name: "Utah" },
  { code: "VT", name: "Vermont" },
  { code: "VA", name: "Virginia" },
  { code: "WA", name: "Washington" },
  { code: "WV", name: "West Virginia" },
  { code: "WI", name: "Wisconsin" },
  { code: "WY", name: "Wyoming" },
];

/** Convenience preset for a common regional territory. Not a default —
 * `isInTerritory` never assumes this list; it is only ever used when a
 * caller explicitly passes it as `territoryStates`. */
export const MIDWEST_STATES: readonly string[] = [
  "IL",
  "IN",
  "IA",
  "KS",
  "MI",
  "MN",
  "MO",
  "ND",
  "OH",
  "SD",
  "WI",
];

/** ISO3166-1 alpha-2 codes + names for the 27 EU member states and the UK —
 * the countries the international territory grammar is expected to name.
 * Used for display (Settings → Territory) only; `parseTerritoryCode`
 * deliberately does NOT check membership here, so any real country code
 * works even before it has a catalog entry. */
export interface CountryInfo {
  code: string;
  name: string;
}

export const EU_UK_COUNTRIES: readonly CountryInfo[] = [
  { code: "AT", name: "Austria" },
  { code: "BE", name: "Belgium" },
  { code: "BG", name: "Bulgaria" },
  { code: "HR", name: "Croatia" },
  { code: "CY", name: "Cyprus" },
  { code: "CZ", name: "Czechia" },
  { code: "DK", name: "Denmark" },
  { code: "EE", name: "Estonia" },
  { code: "FI", name: "Finland" },
  { code: "FR", name: "France" },
  { code: "DE", name: "Germany" },
  { code: "GR", name: "Greece" },
  { code: "HU", name: "Hungary" },
  { code: "IE", name: "Ireland" },
  { code: "IT", name: "Italy" },
  { code: "LV", name: "Latvia" },
  { code: "LT", name: "Lithuania" },
  { code: "LU", name: "Luxembourg" },
  { code: "MT", name: "Malta" },
  { code: "NL", name: "Netherlands" },
  { code: "PL", name: "Poland" },
  { code: "PT", name: "Portugal" },
  { code: "RO", name: "Romania" },
  { code: "SK", name: "Slovakia" },
  { code: "SI", name: "Slovenia" },
  { code: "ES", name: "Spain" },
  { code: "SE", name: "Sweden" },
  { code: "GB", name: "United Kingdom" },
];

const VALID_STATE_CODES = new Set(US_STATES.map((s) => s.code));

/** Is `code` a real 2-letter US state code (from `US_STATES`)?
 *
 * Case-insensitive — callers normalize to uppercase themselves if they need
 * the canonical form; this just answers the membership question.
 */
export function isValidUsStateCode(code: string): boolean {
  return VALID_STATE_CODES.has(code.trim().toUpperCase());
}

/** A canonical territory code, parsed. `country` is always the ISO3166-1
 * alpha-2 part; `subdivision` is the ISO3166-2 suffix or null for a bare
 * country entry. */
export interface ParsedTerritoryCode {
  kind: "country" | "subdivision";
  country: string;
  subdivision: string | null;
}

/** Parse a canonical territory code — shape validation only, uppercase-
 * normalizing on the way in:
 *
 * - bare `A-Z{2}`            -> ISO3166-1 country ("DE", "gb" -> "GB")
 * - `A-Z{2}-alphanum{1,3}`   -> ISO3166-2 subdivision ("US-WI", "de-by")
 *
 * Anything else (empty, "USA", "US-", "US-ABCD", underscores …) is null.
 * Membership in a real ISO table is deliberately NOT checked — the grammar
 * is the contract, so new countries/subdivisions need no code change. */
export function parseTerritoryCode(code: string): ParsedTerritoryCode | null {
  const c = code.trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(c)) {
    return { kind: "country", country: c, subdivision: null };
  }
  const m = /^([A-Z]{2})-([A-Z0-9]{1,3})$/.exec(c);
  if (m) return { kind: "subdivision", country: m[1], subdivision: m[2] };
  return null;
}

/** Normalize a pack `defaultStates` entry to a canonical territory code.
 * Entries have always been US-centric — a bare "PA" means Pennsylvania, NOT
 * Panama, so bare values get the US- prefix. An entry that already carries a
 * dash ("US-PA", "DE-BY") is canonical and passes through uppercased —
 * blindly prefixing those produced "US-US-PA", which fails the grammar and
 * silently degraded the hunt to the whole US. */
export function normalizeDefaultState(entry: string): string {
  const v = entry.trim().toUpperCase();
  return v.includes("-") ? v : `US-${v}`;
}

/** The single canonical territory list for a tenant.
 *
 * Precedence: `territoryCodes` verbatim when set and non-empty; otherwise
 * legacy `territoryStates` upgraded to "US-XX" (bare "WI" there has always
 * meant Wisconsin, never a country); otherwise [] = everywhere. */
export function resolveTenantTerritory(settings: {
  territoryCodes?: string[];
  territoryStates?: string[];
}): string[] {
  if (settings.territoryCodes && settings.territoryCodes.length > 0) {
    return [...settings.territoryCodes];
  }
  if (settings.territoryStates && settings.territoryStates.length > 0) {
    return settings.territoryStates.map((s) => `US-${s.trim().toUpperCase()}`);
  }
  return [];
}

/** Is a place (country + region) inside a canonical territory?
 *
 * - `codes` empty -> always true (everywhere).
 * - `country` null -> treated as "US" (legacy rows predate schools.country).
 * - A country entry ("DE") matches ANY region in that country.
 * - A subdivision entry ("US-WI") requires country AND region to match
 *   (region compare is case-insensitive).
 * - `region` null/empty inside a code-matching country -> true. Unknown
 *   region is never flagged out-of-territory — incomplete data should not
 *   produce a false positive (same stance the legacy `isInTerritory` took
 *   for a null state).
 * - Unparseable entries in `codes` are skipped, never matched.
 */
export function isInTerritoryV2(
  country: string | null,
  region: string | null,
  codes: string[],
): boolean {
  if (codes.length === 0) return true;
  const effectiveCountry = (country?.trim() || "US").toUpperCase();
  const effectiveRegion = region?.trim().toUpperCase() || null;

  for (const raw of codes) {
    const parsed = parseTerritoryCode(raw);
    if (!parsed) continue;
    if (parsed.country !== effectiveCountry) continue;
    if (parsed.kind === "country") return true;
    if (effectiveRegion === null) return true;
    if (parsed.subdivision === effectiveRegion) return true;
  }
  return false;
}

/** Deterministic one-per-day rotation through a canonical territory list —
 * the daily OSM sweep visits one entry per calendar day so a multi-place
 * territory is fully covered over time without hammering the free public
 * Overpass mirrors. Pure so the arithmetic is testable: same UTC day ⇒
 * same pick, consecutive days walk the whole list. */
export function pickDailyTerritory(codes: string[], nowMs: number = Date.now()): string | null {
  if (codes.length === 0) return null;
  const dayIndex = Math.floor(nowMs / (1000 * 60 * 60 * 24)) % codes.length;
  return codes[dayIndex];
}

/** The `count` consecutive rotation entries for today (wrapping), so a big
 * territory (all US states + EU + UK ≈ 79 areas) is covered in days, not
 * months, while each individual Overpass query stays a single polite hit —
 * the caller staggers them through the day. Deterministic: same day, same
 * list, same slice. */
export function pickDailyTerritories(
  codes: string[],
  count: number,
  nowMs: number = Date.now(),
): string[] {
  if (codes.length === 0) return [];
  const n = Math.max(1, Math.min(Math.floor(count), codes.length));
  const dayIndex = Math.floor(nowMs / (1000 * 60 * 60 * 24));
  const start = (dayIndex * n) % codes.length;
  return Array.from({ length: n }, (_, i) => codes[(start + i) % codes.length]);
}

/** Is `state` in-territory for a tenant configured with `territoryStates`?
 *
 * LEGACY US-only entry point — a thin wrapper over `isInTerritoryV2` with
 * US semantics (null country, bare states upgraded to "US-XX"). Original
 * contract preserved:
 *
 * - `territoryStates` undefined or empty -> always true (national default).
 * - `state` null/undefined/empty -> always true (unknown state is never
 *   flagged out-of-territory — incomplete school data should not produce a
 *   false positive).
 * - Otherwise: case-insensitive membership check.
 */
export function isInTerritory(
  state: string | null | undefined,
  territoryStates?: string[],
): boolean {
  return isInTerritoryV2(null, state ?? null, resolveTenantTerritory({ territoryStates }));
}
