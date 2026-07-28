/** Pure quote math for deal line items. No DB imports, no side effects —
 * mirrors src/deals/commission.ts so both are unit-testable in isolation.
 *
 * A quote is deliberately a PLAIN SUM of its lines: discounts are ordinary
 * lines carrying a negative unit price, never a separate rule applied at
 * total time. That keeps "what did we quote them?" answerable by reading
 * the lines, with no hidden arithmetic. */

import type { ProductKind } from "@/db/schema/catalog";

/** The flyer's combo offer: a sim bundle + the computer bundle on the same
 * quote takes $200 off. */
export const COMBO_DISCOUNT_CENTS = 20_000;
export const COMBO_DISCOUNT_SKU = "COMBO_DISCOUNT";

export interface LineItemForQuote {
  kind: ProductKind;
  quantity: number;
  unitPriceCents: number;
  sku?: string | null;
}

export interface QuoteTotals {
  /** Sum of every non-discount line. */
  subtotalCents: number;
  /** Sum of discount lines, as a NEGATIVE number. */
  discountCents: number;
  /** subtotal + discount. This is what lands on deals.dealValueCents. */
  totalCents: number;
  lineCount: number;
}

/** Extended price of a single line. Quantity is clamped at 0 so a bad row
 * can never subtract from a quote by carrying a negative count — negative
 * money is expressed by the unit price of a `discount` line, one way only. */
export function lineTotalCents(item: LineItemForQuote): number {
  return Math.max(0, item.quantity) * item.unitPriceCents;
}

export function quoteTotals(items: LineItemForQuote[]): QuoteTotals {
  let subtotalCents = 0;
  let discountCents = 0;

  for (const item of items) {
    const total = lineTotalCents(item);
    if (item.kind === "discount") discountCents += total;
    else subtotalCents += total;
  }

  return {
    subtotalCents,
    discountCents,
    totalCents: subtotalCents + discountCents,
    lineCount: items.length,
  };
}

/** Is the flyer's combo offer earned by these lines — a sim bundle AND the
 * computer bundle, with the discount not already applied?
 *
 * Returns a suggestion only; nothing auto-inserts. The rep applies it, so
 * the quote stays something a person put together line by line. */
export function comboDiscountEarned(items: LineItemForQuote[]): boolean {
  const hasSimBundle = items.some(
    (item) => item.kind === "sim_bundle" && Math.max(0, item.quantity) > 0,
  );
  const hasComputerBundle = items.some(
    (item) => item.kind === "computer_bundle" && Math.max(0, item.quantity) > 0,
  );
  const alreadyApplied = items.some((item) => item.sku === COMBO_DISCOUNT_SKU);
  return hasSimBundle && hasComputerBundle && !alreadyApplied;
}
