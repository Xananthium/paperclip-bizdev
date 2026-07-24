import { describe, expect, it } from "vitest";
import { addBusinessDays, protectionExpiresAt, reviewDueAt } from "@/deals/dates";

/** All test dates are built with the local (year, monthIndex, day, ...)
 * constructor rather than ISO-string parsing, so the getDate()/getMonth()/
 * getDay() arithmetic under test lines up exactly regardless of the
 * machine's timezone. */

describe("addBusinessDays", () => {
  it("skips a weekend, landing on the next Thursday from a Thursday +5", () => {
    // 2026-01-01 is a Thursday.
    const thursday = new Date(2026, 0, 1);
    const result = addBusinessDays(thursday, 5);

    // Fri(1) Sat(skip) Sun(skip) Mon(2) Tue(3) Wed(4) Thu(5) => 2026-01-08.
    expect(result.getFullYear()).toBe(2026);
    expect(result.getMonth()).toBe(0);
    expect(result.getDate()).toBe(8);
    expect(result.getDay()).toBe(4); // Thursday
  });

  it("never lands on a Saturday or Sunday for any positive n up to two weeks", () => {
    const start = new Date(2026, 0, 1);
    for (let n = 1; n <= 14; n++) {
      const result = addBusinessDays(start, n);
      expect(result.getDay()).not.toBe(0);
      expect(result.getDay()).not.toBe(6);
    }
  });

  it("does not mutate the input Date", () => {
    const original = new Date(2026, 0, 1);
    const snapshot = original.getTime();
    addBusinessDays(original, 5);
    expect(original.getTime()).toBe(snapshot);
  });

  it("supports walking backwards with a negative n", () => {
    // 2026-01-08 is a Thursday; -5 business days should return to 2026-01-01.
    const thursday = new Date(2026, 0, 8);
    const result = addBusinessDays(thursday, -5);
    expect(result.getFullYear()).toBe(2026);
    expect(result.getMonth()).toBe(0);
    expect(result.getDate()).toBe(1);
  });
});

describe("reviewDueAt", () => {
  it("is exactly 5 business days after registration", () => {
    const registeredAt = new Date(2026, 0, 1); // Thursday
    const due = reviewDueAt(registeredAt);
    expect(due.getFullYear()).toBe(2026);
    expect(due.getMonth()).toBe(0);
    expect(due.getDate()).toBe(8);
  });
});

describe("protectionExpiresAt", () => {
  it("handles the Dec 31 +24mo month-rollover case cleanly", () => {
    // December has 31 days in every year, so this specifically verifies no
    // accidental drift into January from naive date-math.
    const registeredAt = new Date(2025, 11, 31); // Dec 31, 2025
    const result = protectionExpiresAt(registeredAt, null);

    // max(registeredAt+24mo, registeredAt+12mo) = registeredAt+24mo here,
    // since there is no lastActivity to push the 12mo candidate further.
    expect(result.getFullYear()).toBe(2027);
    expect(result.getMonth()).toBe(11); // December
    expect(result.getDate()).toBe(31);
  });

  it("clamps Feb 29 (leap year) correctly across two non-leap-year landings", () => {
    const registeredAt = new Date(2028, 1, 29); // Feb 29, 2028 (leap year)
    const result = protectionExpiresAt(registeredAt, null);

    // +24mo -> Feb 2030 (not leap) clamps to Feb 28, 2030.
    // +12mo -> Feb 2029 (not leap) clamps to Feb 28, 2029.
    // The later of the two is the 24mo candidate.
    expect(result.getFullYear()).toBe(2030);
    expect(result.getMonth()).toBe(1); // February
    expect(result.getDate()).toBe(28);
  });

  it("picks the LATER of the two candidates when recent activity pushes past the registration ceiling", () => {
    const registeredAt = new Date(2020, 0, 1);
    const lastActivityAt = new Date(2026, 0, 1); // six years of activity later
    const result = protectionExpiresAt(registeredAt, lastActivityAt);

    // fromRegistration = 2022-01-01; fromActivity = 2027-01-01. Activity wins.
    expect(result.getFullYear()).toBe(2027);
    expect(result.getMonth()).toBe(0);
    expect(result.getDate()).toBe(1);
  });

  it("falls back to registeredAt as the activity basis when lastActivityAt is null", () => {
    const registeredAt = new Date(2026, 0, 1);
    const withNullActivity = protectionExpiresAt(registeredAt, null);
    const withActivityEqualToRegistration = protectionExpiresAt(registeredAt, registeredAt);

    expect(withNullActivity.getTime()).toBe(withActivityEqualToRegistration.getTime());
  });

  it("advancing lastActivityAt pushes expiry further out than registeredAt alone", () => {
    const registeredAt = new Date(2024, 0, 1);
    const baseline = protectionExpiresAt(registeredAt, null);

    const laterActivity = new Date(2025, 6, 1); // well within the 24mo ceiling
    const advanced = protectionExpiresAt(registeredAt, laterActivity);

    expect(advanced.getTime()).toBeGreaterThan(baseline.getTime());
  });
});
