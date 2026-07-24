import { describe, expect, it } from "vitest";
import { isDueForAutoAccept, isDueForExpiry } from "@/deals/protection-sweep-selectors";

describe("isDueForAutoAccept", () => {
  const now = new Date("2026-07-20T12:00:00Z");

  it("is true for a pending_review row whose review window has elapsed", () => {
    expect(
      isDueForAutoAccept({ status: "pending_review", reviewDueAt: new Date("2026-07-19T12:00:00Z") }, now),
    ).toBe(true);
  });

  it("is false for a pending_review row still within its window", () => {
    expect(
      isDueForAutoAccept({ status: "pending_review", reviewDueAt: new Date("2026-07-21T12:00:00Z") }, now),
    ).toBe(false);
  });

  it("is inclusive at the exact boundary", () => {
    expect(isDueForAutoAccept({ status: "pending_review", reviewDueAt: now }, now)).toBe(true);
  });

  it("is false for any status other than pending_review, even if the due date has passed", () => {
    const overdue = new Date("2026-07-19T12:00:00Z");
    expect(isDueForAutoAccept({ status: "accepted", reviewDueAt: overdue }, now)).toBe(false);
    expect(isDueForAutoAccept({ status: "rejected", reviewDueAt: overdue }, now)).toBe(false);
    expect(isDueForAutoAccept({ status: "expired", reviewDueAt: overdue }, now)).toBe(false);
  });
});

describe("isDueForExpiry", () => {
  const now = new Date("2026-07-20T12:00:00Z");

  it("is true for an accepted row whose protection window has elapsed", () => {
    expect(
      isDueForExpiry({ status: "accepted", protectionExpiresAt: new Date("2026-07-19T12:00:00Z") }, now),
    ).toBe(true);
  });

  it("is false for an accepted row still within its protection window", () => {
    expect(
      isDueForExpiry({ status: "accepted", protectionExpiresAt: new Date("2026-07-21T12:00:00Z") }, now),
    ).toBe(false);
  });

  it("is inclusive at the exact boundary", () => {
    expect(isDueForExpiry({ status: "accepted", protectionExpiresAt: now }, now)).toBe(true);
  });

  it("is false for any status other than accepted, even if the expiry date has passed", () => {
    const overdue = new Date("2026-07-19T12:00:00Z");
    expect(isDueForExpiry({ status: "pending_review", protectionExpiresAt: overdue }, now)).toBe(false);
    expect(isDueForExpiry({ status: "rejected", protectionExpiresAt: overdue }, now)).toBe(false);
    expect(isDueForExpiry({ status: "expired", protectionExpiresAt: overdue }, now)).toBe(false);
  });
});
