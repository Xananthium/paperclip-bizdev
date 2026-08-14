/** Per-tenant feature entitlements — the white-label upsell surface.
 *
 * Pure: takes settings, returns booleans. No DB, no env, no request context,
 * so every gate is unit-testable and the same answer everywhere (pipeline,
 * API, UI).
 *
 * The product shape this encodes: the base product is fit-based prospecting
 * — who matches the offer. BUYER INTENT (demand evidence: who looks like
 * they are entering a buying window, and how fresh/trustworthy that evidence
 * is) is a separately sold capability. A tenant without it still gets a
 * complete, honest CRM; it just ranks on fit and never claims timing.
 *
 * This split is only safe because the v2 spec defines `fit_score` with the
 * invariant "no intent, research, web behavior, reply, meeting or
 * opportunity feature" (docs/revenue-os/engineer-pack-2026-07-28/
 * intent-scoring-spec.yaml). Fit is computable with the intent subsystem
 * switched entirely off — it is not a degraded score, it is a different,
 * complete one. */

import type { TenantSettings } from "@/db/schema/core";

export type FeatureKey = "buyerIntent" | "insights";

/** Default OFF: gated capabilities are sold, not assumed. A tenant that has
 * not bought one must never silently receive it — that is the difference
 * between an upsell and a giveaway. Existing tenants are granted explicitly
 * (see scripts/set-entitlement.ts), never by defaulting these to true.
 * `insights` gates the reporting/dashboards area (nav, pages, APIs). */
export const FEATURE_DEFAULTS: Record<FeatureKey, boolean> = {
  buyerIntent: false,
  insights: false,
};

/** Beta-program tenants get EVERYTHING, permanently, and can never be
 * paywalled by anything added later.
 *
 * This is a product commitment, not a convenience: the reference customer
 * proves the whole system works, and a reference customer who hits a
 * paywall — or who loses a capability because a flag was flipped, a default
 * changed, or a new gated feature shipped — is a broken demo of the thing
 * we are selling. The gating exists for tenants who come after.
 *
 * Checked BEFORE the per-feature flag, so an accidental `false` on a
 * specific feature cannot take a capability away from a beta tenant. The
 * only way to remove one is to remove them from the beta program. */
export function isBetaTenant(
  settings: Pick<TenantSettings, "betaProgram"> | undefined | null,
): boolean {
  return settings?.betaProgram === true;
}

export function hasFeature(
  settings:
    | Pick<TenantSettings, "features" | "betaProgram">
    | undefined
    | null,
  key: FeatureKey,
): boolean {
  if (isBetaTenant(settings)) return true;
  const value = settings?.features?.[key];
  return typeof value === "boolean" ? value : FEATURE_DEFAULTS[key];
}

/** Convenience gate for the Insights reporting area. */
export function insightsEnabled(
  settings:
    | Pick<TenantSettings, "features" | "betaProgram">
    | undefined
    | null,
): boolean {
  return hasFeature(settings, "insights");
}

/** Convenience for the most-checked gate. */
export function buyerIntentEnabled(
  settings:
    | Pick<TenantSettings, "features" | "betaProgram">
    | undefined
    | null,
): boolean {
  return hasFeature(settings, "buyerIntent");
}

/** What a lead-list "intent" filter is asking for.
 *
 * `with`/`without` are only meaningful when the tenant HAS buyer intent —
 * with the feature off there is no intent evidence to divide on, so callers
 * must treat every lead as unfiltered rather than showing an empty list. */
export type IntentFilter = "with" | "without" | "all";

export function parseIntentFilter(raw: string | undefined | null): IntentFilter {
  return raw === "with" || raw === "without" ? raw : "all";
}

/** Resolves the filter actually applied, given the tenant's entitlement.
 * Collapses to "all" when the feature is off. */
export function effectiveIntentFilter(
  raw: string | undefined | null,
  settings:
    | Pick<TenantSettings, "features" | "betaProgram">
    | undefined
    | null,
): IntentFilter {
  const requested = parseIntentFilter(raw);
  return buyerIntentEnabled(settings) ? requested : "all";
}
