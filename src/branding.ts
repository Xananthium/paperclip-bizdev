/** Default (non-tenant) product identity.
 *
 * Tenants can white-label via `tenants.branding.productName` (see
 * `app/(app)/layout.tsx` and `app/(app)/settings/branding`), but that row
 * only exists once a session is established. Pre-auth surfaces — the login
 * screen, the root `<title>` — render before we know which tenant is
 * asking, so they fall back to this constant instead of a literal string.
 *
 * Kept generic on purpose: this codebase is deployed to prospects over
 * temporary tunnels ahead of any tenant-specific branding being configured,
 * so the un-branded default must never leak the internal product name.
 * Override via NEXT_PUBLIC_PRODUCT_NAME if a deployment needs a different
 * pre-auth default without a code change. */
export const DEFAULT_PRODUCT_NAME =
  process.env.NEXT_PUBLIC_PRODUCT_NAME?.trim() || "CRM";
