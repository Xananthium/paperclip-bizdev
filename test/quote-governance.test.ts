/** Quote governance (blueprint §4, acceptance test 10): a quote render is
 * blocked when its price-card version no longer matches the current pack
 * version, or when the quote has expired. Ungoverned deals (no stamped
 * version — every deal today) pass untouched. */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/db/client", () => ({ db: {}, sql: {} }));

import { quoteRenderBlocked } from "@/deals/quote";

const NOW = new Date("2026-08-06T12:00:00Z");

describe("quoteRenderBlocked", () => {
  it("passes an ungoverned deal (no stamped price-card version)", () => {
    expect(quoteRenderBlocked({}, 3, NOW)).toBeNull();
  });

  it("passes a matching, unexpired quote", () => {
    expect(
      quoteRenderBlocked(
        { quotePriceCardVersion: 3, quoteExpiresAt: new Date("2026-09-01") },
        3,
        NOW,
      ),
    ).toBeNull();
  });

  it("blocks a stale price card", () => {
    expect(quoteRenderBlocked({ quotePriceCardVersion: 2 }, 3, NOW)).toBe(
      "stale_price_card",
    );
  });

  it("blocks an expired quote", () => {
    expect(
      quoteRenderBlocked(
        { quotePriceCardVersion: 3, quoteExpiresAt: new Date("2026-08-01") },
        3,
        NOW,
      ),
    ).toBe("quote_expired");
  });
});
