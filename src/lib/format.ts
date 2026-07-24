/** Formats an integer cents value as a localized USD currency string, e.g.
 * `formatCents(123456)` -> "$1,234.56". Negative cents (an overpaid
 * commission balance, for instance) format correctly as e.g. "-$12.34". */
export function formatCents(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}
