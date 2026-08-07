/** DB shell around the pure quote math in src/deals/line-items.ts.
 *
 * `deals.dealValueCents` stays the stored roll-up (pipeline reports, the
 * deals list and the dashboard all read it) — it is RECOMPUTED from the
 * line items on every line change rather than edited by hand, so a quote
 * and the deal value can never disagree. A deal with no line items keeps
 * whatever value was typed on it: the roll-up only takes over once someone
 * actually quotes something. */
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { deals, dealLineItems } from "@/db/schema";
import { quoteTotals, type LineItemForQuote, type QuoteTotals } from "./line-items";

/** Quote-governance render guard (blueprint §4 + acceptance test 10): a
 * quote may only render/send while its price-card version matches the
 * current pack version and it has not expired. Returns the blocking reason
 * or null. Deals without governance fields (every deal today) pass — the
 * fields are stamped when a quote is approved, so the rule only binds
 * quotes that were actually governed. */
export function quoteRenderBlocked(
  deal: {
    quotePriceCardVersion?: number | null;
    quoteExpiresAt?: Date | null;
  },
  currentPackVersion: number,
  now: Date = new Date(),
): "stale_price_card" | "quote_expired" | null {
  if (
    deal.quotePriceCardVersion != null &&
    deal.quotePriceCardVersion !== currentPackVersion
  ) {
    return "stale_price_card";
  }
  if (deal.quoteExpiresAt && new Date(deal.quoteExpiresAt) <= now) {
    return "quote_expired";
  }
  return null;
}

export async function loadLineItems(tenantId: string, dealId: string) {
  return db
    .select()
    .from(dealLineItems)
    .where(and(eq(dealLineItems.tenantId, tenantId), eq(dealLineItems.dealId, dealId)))
    .orderBy(asc(dealLineItems.sortOrder), asc(dealLineItems.createdAt));
}

/** Recomputes and persists deals.dealValueCents from the deal's line items.
 * Returns the totals it wrote. No-op on the deal row when there are no line
 * items — see the note above. */
export async function recomputeDealValue(
  tenantId: string,
  dealId: string,
): Promise<QuoteTotals> {
  const items = await loadLineItems(tenantId, dealId);
  const totals = quoteTotals(items as LineItemForQuote[]);

  if (items.length > 0) {
    await db
      .update(deals)
      .set({ dealValueCents: totals.totalCents, updatedAt: new Date() })
      .where(and(eq(deals.id, dealId), eq(deals.tenantId, tenantId)));
  }

  return totals;
}
