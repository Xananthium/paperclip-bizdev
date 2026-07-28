import { describe, expect, it } from "vitest";
import {
  COMBO_DISCOUNT_CENTS,
  COMBO_DISCOUNT_SKU,
  comboDiscountEarned,
  lineTotalCents,
  quoteTotals,
  type LineItemForQuote,
} from "@/deals/line-items";

/** Real flyer prices, so a regression in the catalog seed shows up here. */
const ENTRY: LineItemForQuote = { kind: "sim_bundle", quantity: 1, unitPriceCents: 210_000 };
const PRO: LineItemForQuote = { kind: "sim_bundle", quantity: 1, unitPriceCents: 440_000 };
const COMPUTER: LineItemForQuote = {
  kind: "computer_bundle",
  quantity: 1,
  unitPriceCents: 150_000,
};
const COMBO: LineItemForQuote = {
  kind: "discount",
  quantity: 1,
  unitPriceCents: -COMBO_DISCOUNT_CENTS,
  sku: COMBO_DISCOUNT_SKU,
};

describe("lineTotalCents", () => {
  it("multiplies quantity by unit price", () => {
    expect(lineTotalCents({ ...ENTRY, quantity: 4 })).toBe(840_000);
  });

  it("clamps a negative quantity to 0 rather than inverting the line", () => {
    expect(lineTotalCents({ ...ENTRY, quantity: -2 })).toBe(0);
  });

  it("keeps a discount line negative", () => {
    expect(lineTotalCents(COMBO)).toBe(-20_000);
  });
});

describe("quoteTotals", () => {
  it("returns zeros for an empty quote", () => {
    expect(quoteTotals([])).toEqual({
      subtotalCents: 0,
      discountCents: 0,
      totalCents: 0,
      lineCount: 0,
    });
  });

  it("separates discounts from the subtotal and sums to the total", () => {
    // A lab order: 4 Entry bundles + the computer bundle, combo applied.
    const totals = quoteTotals([{ ...ENTRY, quantity: 4 }, COMPUTER, COMBO]);
    expect(totals.subtotalCents).toBe(990_000);
    expect(totals.discountCents).toBe(-20_000);
    expect(totals.totalCents).toBe(970_000);
    expect(totals.lineCount).toBe(3);
  });

  it("a championship line is ordinary revenue, not a discount", () => {
    const totals = quoteTotals([
      PRO,
      { kind: "championship", quantity: 1, unitPriceCents: 50_000 },
    ]);
    expect(totals.subtotalCents).toBe(490_000);
    expect(totals.discountCents).toBe(0);
    expect(totals.totalCents).toBe(490_000);
  });
});

describe("comboDiscountEarned", () => {
  it("is earned by a sim bundle plus the computer bundle", () => {
    expect(comboDiscountEarned([ENTRY, COMPUTER])).toBe(true);
  });

  it("is not earned by a sim bundle alone", () => {
    expect(comboDiscountEarned([ENTRY])).toBe(false);
  });

  it("is not earned by the computer bundle alone", () => {
    expect(comboDiscountEarned([COMPUTER])).toBe(false);
  });

  it("is not offered twice once applied", () => {
    expect(comboDiscountEarned([ENTRY, COMPUTER, COMBO])).toBe(false);
  });

  it("ignores a zero-quantity bundle line", () => {
    expect(comboDiscountEarned([{ ...ENTRY, quantity: 0 }, COMPUTER])).toBe(false);
  });
});
