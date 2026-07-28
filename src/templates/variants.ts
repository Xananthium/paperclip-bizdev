/** Stable variant selection.
 *
 * Two rules make this trustworthy rather than merely random:
 *
 *  1. DETERMINISTIC — the same lead always gets the same variant. A draft
 *     that is cancelled and regenerated must not silently change its pitch,
 *     and a rep who reads a draft, walks away, and comes back should find
 *     the same email. Randomness here would make the approvals queue
 *     unreproducible.
 *  2. EVENLY SPREAD — different leads get different variants, which is the
 *     entire point: a hundred emails that differ only in the school name
 *     read as a mail merge to a human and as bulk to a mailbox provider.
 *
 * FNV-1a: tiny, dependency-free, and well distributed over short strings
 * like a UUID. Not a security hash and never used as one.
 */
export function stableHash(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Index into `count` options for this seed. Returns 0 for a non-positive
 * count so callers can pass an empty list without special-casing. */
export function pickIndex(seed: string, count: number): number {
  if (count <= 0) return 0;
  return stableHash(seed) % count;
}

/** Pick one of `options` for this seed. A second `salt` lets one lead get
 * independently-varying choices — the template variant and the evidence
 * phrasing must not move in lockstep, or the "variants" collapse back into
 * a handful of fixed emails. */
export function pickFor<T>(seed: string, options: readonly T[], salt = ""): T | undefined {
  if (options.length === 0) return undefined;
  return options[pickIndex(`${salt}:${seed}`, options.length)];
}
