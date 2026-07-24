/** Pure territory logic. No DB imports, no side effects.
 *
 * A tenant's territory is the set of US states (2-letter codes) they are
 * allowed to sell into. `territoryStates` lives in `tenants.settings`
 * (see src/db/schema/core.ts's `TenantSettings.territoryStates`) and is
 * OPTIONAL — undefined or an empty array both mean "national": every state
 * (and every school with no state on file) is in-territory.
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

const VALID_STATE_CODES = new Set(US_STATES.map((s) => s.code));

/** Is `code` a real 2-letter US state code (from `US_STATES`)?
 *
 * Case-insensitive — callers normalize to uppercase themselves if they need
 * the canonical form; this just answers the membership question.
 */
export function isValidUsStateCode(code: string): boolean {
  return VALID_STATE_CODES.has(code.trim().toUpperCase());
}

/** Is `state` in-territory for a tenant configured with `territoryStates`?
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
  if (!territoryStates || territoryStates.length === 0) return true;
  if (!state) return true;

  const normalizedState = state.trim().toUpperCase();
  return territoryStates.some((s) => s.trim().toUpperCase() === normalizedState);
}
