/** Product-truth claim gating — the rule that a draft may only carry a claim
 * whose status is allowed for external copy, whose reverify date has not
 * passed, and whose safe_for list includes the task at hand. The catalog
 * ships inside the pack's config.productTruth so a customer pack fully
 * controls what its drafts may say; packs without a catalog simply have no
 * claim slots. Deterministic: no generation, only selection. */

export interface ProductTruthClaim {
  id: string;
  status: string;
  reverifyAfter?: string;
  safeFor?: string[];
  text: string;
  /** Claim class for default-expiry semantics (blueprint §19): a claim
   * that names a competitor's price or a researched account fact goes
   * stale on a published schedule even when the pack author forgot to set
   * reverifyAfter. Requires verifiedAt to anchor the clock. */
  class?: "competitor_price" | "research_fact" | "product_fact";
  /** Integration-registry key this claim names (blueprint §10/§1.3: a
   * system may be called supported only while its registry row is
   * passing). FAIL CLOSED: a system-naming claim renders only when the
   * caller supplies that system in passingSystems. */
  system?: string;
  /** When the claim was last verified against its source — the anchor for
   * class-default expiry. */
  verifiedAt?: string;
}

export interface ProductTruthCatalog {
  allowedStatuses?: string[];
  rule?: string;
  claims?: ProductTruthClaim[];
  proofPoints?: Record<string, { claimId: string; text: string; limit: string }>;
}

export type ProductTruthTask =
  | "research"
  | "outreach"
  | "discovery"
  | "follow_up"
  | "technical_follow_up";

const DEFAULT_ALLOWED_STATUSES = [
  "approved_public_fact",
  "approved_public_customer_story",
];

/** Class-default reverify windows (days). Explicit reverifyAfter always
 * wins; these only fill the gap when a classed claim carries verifiedAt. */
const CLASS_REVERIFY_DAYS: Record<NonNullable<ProductTruthClaim["class"]>, number> = {
  competitor_price: 30,
  research_fact: 90,
  product_fact: 365,
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Effective reverify deadline: explicit reverifyAfter, else the class
 * default anchored at verifiedAt, else none (claim never auto-expires). */
export function reverifyDeadline(claim: ProductTruthClaim): Date | null {
  if (claim.reverifyAfter) return new Date(claim.reverifyAfter);
  if (claim.class && claim.verifiedAt) {
    return new Date(new Date(claim.verifiedAt).getTime() + CLASS_REVERIFY_DAYS[claim.class] * DAY_MS);
  }
  return null;
}

export function productTruthOf(packConfig: unknown): ProductTruthCatalog | null {
  const catalog = (packConfig as { productTruth?: ProductTruthCatalog } | null)
    ?.productTruth;
  return catalog ?? null;
}

/** Claims currently usable for `task`: allowed status AND not past their
 * reverify deadline AND task-permitted. Everything else — needs-substantiation
 * metrics, beta features, sensitive pricing, expired facts — is invisible
 * to the drafting layer. */
export function allowedClaims(
  catalog: ProductTruthCatalog | null,
  task: ProductTruthTask,
  now: Date = new Date(),
  opts: { passingSystems?: Set<string> } = {},
): ProductTruthClaim[] {
  if (!catalog?.claims) return [];
  const allowedStatuses = catalog.allowedStatuses ?? DEFAULT_ALLOWED_STATUSES;
  return catalog.claims.filter((claim) => {
    if (!allowedStatuses.includes(claim.status)) return false;
    const deadline = reverifyDeadline(claim);
    if (deadline && deadline <= now) return false;
    if (claim.safeFor && !claim.safeFor.includes(task)) return false;
    // A system-naming claim is invisible unless that system's registry row
    // is currently passing — fail closed when no registry set is supplied.
    if (claim.system && !opts.passingSystems?.has(claim.system)) return false;
    return true;
  });
}

/** The lane's proof point for follow-up drafts — only when its backing claim
 * survives allowedClaims for the task. Returns null (draft renders without a
 * proof template, or fails its required slot) rather than an unapproved or
 * expired claim. */
export function proofPointFor(
  catalog: ProductTruthCatalog | null,
  laneKey: string,
  task: ProductTruthTask = "follow_up",
  now: Date = new Date(),
): { text: string; limit: string } | null {
  const point = catalog?.proofPoints?.[laneKey];
  if (!point) return null;
  const usable = allowedClaims(catalog, task, now).some(
    (c) => c.id === point.claimId,
  );
  return usable ? { text: point.text, limit: point.limit } : null;
}
