import { describe, expect, it } from "vitest";
import { commissionEarnedCents, dealCommissionSummary } from "@/deals/commission";

describe("commissionEarnedCents", () => {
  it("computes round(amountCents * rateBps / 10000) for an evenly divisible case", () => {
    // $1,000.00 at 20% (2000 bps) = $200.00 exactly.
    expect(commissionEarnedCents(100_000, 2000)).toBe(20_000);
  });

  it("rounds to the nearest cent when the division is not even", () => {
    // 333 cents * 2000 bps / 10000 = 66.6 -> rounds to 67.
    expect(commissionEarnedCents(333, 2000)).toBe(67);
    // 100 cents * 3333 bps / 10000 = 33.33 -> rounds to 33.
    expect(commissionEarnedCents(100, 3333)).toBe(33);
    // 150 cents * 3333 bps / 10000 = 49.995 -> rounds to 50.
    expect(commissionEarnedCents(150, 3333)).toBe(50);
  });

  it("returns 0 for a 0 bps rate", () => {
    expect(commissionEarnedCents(50_000, 0)).toBe(0);
  });
});

describe("dealCommissionSummary", () => {
  it("sums collected, earned, and paid across multiple collections", () => {
    const summary = dealCommissionSummary(
      [
        { amountCents: 100_000, commissionRateSnapshotBps: 2000, commissionPaidCents: 20_000 },
        { amountCents: 50_000, commissionRateSnapshotBps: 2000, commissionPaidCents: 0 },
      ],
      2000,
    );

    expect(summary.collectedCents).toBe(150_000);
    // 20,000 (100k @ 20%) + 10,000 (50k @ 20%) = 30,000.
    expect(summary.earnedCents).toBe(30_000);
    expect(summary.paidCents).toBe(20_000);
    expect(summary.balanceCents).toBe(10_000);
  });

  it("uses the per-collection snapshot rate when present, over the fallback", () => {
    const summary = dealCommissionSummary(
      [{ amountCents: 100_000, commissionRateSnapshotBps: 1000, commissionPaidCents: 0 }],
      2000, // fallback would give 20,000; snapshot should give 10,000
    );

    expect(summary.earnedCents).toBe(10_000);
  });

  it("falls back to the tenant default rate when the snapshot is null", () => {
    const summary = dealCommissionSummary(
      [{ amountCents: 100_000, commissionRateSnapshotBps: null, commissionPaidCents: 0 }],
      1500,
    );

    expect(summary.earnedCents).toBe(15_000);
  });

  it("computes balance as earned minus paid, including a case where paid exceeds earned", () => {
    const summary = dealCommissionSummary(
      [{ amountCents: 10_000, commissionRateSnapshotBps: 2000, commissionPaidCents: 5_000 }],
      2000,
    );

    // earned = 2,000; paid = 5,000 (an overpayment/advance) -> balance negative.
    expect(summary.earnedCents).toBe(2_000);
    expect(summary.paidCents).toBe(5_000);
    expect(summary.balanceCents).toBe(-3_000);
  });

  it("returns all zeros for an empty collections list", () => {
    const summary = dealCommissionSummary([], 2000);
    expect(summary).toEqual({
      collectedCents: 0,
      earnedCents: 0,
      paidCents: 0,
      balanceCents: 0,
    });
  });

  it("drives commission math from amountCents alone, never from exclusion fields", () => {
    // dealCommissionSummary's collection type has no excluded* fields at
    // all — amountCents is presumed already net. A collection recorded
    // with a large gross amount that had tax/shipping/passthrough carved
    // out before amountCents was set must earn commission on the NET
    // figure only, which this asserts by using a deliberately "small"
    // net amountCents alongside a large nominal rate, and confirming nothing
    // beyond amountCents/rate influences the result.
    const netAmountCents = 40_000; // gross was much higher before exclusions
    const summary = dealCommissionSummary(
      [{ amountCents: netAmountCents, commissionRateSnapshotBps: 2000, commissionPaidCents: 0 }],
      2000,
    );

    expect(summary.collectedCents).toBe(netAmountCents);
    expect(summary.earnedCents).toBe(commissionEarnedCents(netAmountCents, 2000));
  });
});
