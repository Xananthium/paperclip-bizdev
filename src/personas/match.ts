/** Persona ↔ contact matching. Same technique the scoring engine uses for
 * decision titles (lowercase substring over keywords), narrowed to each
 * persona's own titleKeywords:
 *   - the LONGEST matched keyword wins ("industrial design" beats "design"),
 *   - `primary` tier breaks a same-length tie,
 *   - no title or no match → null (never guess).
 * Pure — testable without a database. */

export interface MatchablePersona {
  id: string;
  tier: "primary" | "secondary";
  titleKeywords: string[];
}

export function matchPersona(
  title: string | null | undefined,
  personas: MatchablePersona[],
): MatchablePersona | null {
  if (!title) return null;
  const lower = title.toLowerCase();

  let best: { persona: MatchablePersona; length: number } | null = null;
  for (const persona of personas) {
    for (const raw of persona.titleKeywords) {
      const kw = raw.toLowerCase().trim();
      if (!kw || !lower.includes(kw)) continue;
      const better =
        !best ||
        kw.length > best.length ||
        (kw.length === best.length && persona.tier === "primary" && best.persona.tier !== "primary");
      if (better) best = { persona, length: kw.length };
    }
  }
  return best?.persona ?? null;
}

/** Retail-persona prohibition (Vectary targeting spec v2.1, Step 9): store
 * managers, retail buyers, merchandising coordinators, and general retail
 * operations are never outreach targets, no matter how large the account.
 * Same lowercase-substring technique as matchPersona; keywords come from the
 * pack (config.targeting.prohibitedContactTitleKeywords). Pure. */
export function isProhibitedPersonaTitle(
  title: string | null | undefined,
  prohibitedKeywords: string[],
): boolean {
  if (!title) return false;
  const lower = title.toLowerCase();
  return prohibitedKeywords.some((raw) => {
    const kw = raw.toLowerCase().trim();
    return kw.length > 0 && lower.includes(kw);
  });
}
