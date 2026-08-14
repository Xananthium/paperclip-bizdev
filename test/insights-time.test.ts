/** Period math — the timezone/DST-sensitive core of Insights. Endpoints are
 * computed in TS as local-midnight UTC instants; these tests pin the DST
 * transitions (America/New_York springs forward 2026-03-08, falls back
 * 2026-11-01) and the relative-period calendar rules. */
import { describe, expect, it } from "vitest";
import {
  localDateRangeUtc,
  localDateString,
  localMidnightUtc,
  resolveRelativePeriod,
  resolveTimeZone,
  shiftPeriod,
} from "../src/insights/time";

const NY = "America/New_York";

describe("localMidnightUtc", () => {
  it("EST midnight is 05:00 UTC", () => {
    expect(localMidnightUtc(2026, 1, 15, NY).toISOString()).toBe("2026-01-15T05:00:00.000Z");
  });
  it("EDT midnight is 04:00 UTC", () => {
    expect(localMidnightUtc(2026, 7, 15, NY).toISOString()).toBe("2026-07-15T04:00:00.000Z");
  });
  it("spring-forward day still starts at its own local midnight", () => {
    // 2026-03-08: DST begins at 02:00 local. Midnight is still EST.
    expect(localMidnightUtc(2026, 3, 8, NY).toISOString()).toBe("2026-03-08T05:00:00.000Z");
    // The NEXT day starts in EDT.
    expect(localMidnightUtc(2026, 3, 9, NY).toISOString()).toBe("2026-03-09T04:00:00.000Z");
  });
  it("fall-back day spans 25 hours", () => {
    const start = localMidnightUtc(2026, 11, 1, NY);
    const end = localMidnightUtc(2026, 11, 2, NY);
    expect((end.getTime() - start.getTime()) / 3_600_000).toBe(25);
  });
  it("normalizes day overflow (Jan 32 → Feb 1)", () => {
    expect(localMidnightUtc(2026, 1, 32, NY).toISOString()).toBe(
      localMidnightUtc(2026, 2, 1, NY).toISOString(),
    );
  });
});

describe("localDateRangeUtc", () => {
  it("covers the inclusive local dates as [start, end) UTC", () => {
    const p = localDateRangeUtc("2026-08-01", "2026-08-07", NY);
    expect(p.startUtc.toISOString()).toBe("2026-08-01T04:00:00.000Z");
    expect(p.endUtc.toISOString()).toBe("2026-08-08T04:00:00.000Z");
  });
  it("a range crossing spring-forward is one hour short of nominal", () => {
    const p = localDateRangeUtc("2026-03-07", "2026-03-08", NY);
    expect((p.endUtc.getTime() - p.startUtc.getTime()) / 3_600_000).toBe(47);
  });
});

describe("resolveRelativePeriod", () => {
  const now = new Date("2026-08-14T18:00:00Z"); // Fri Aug 14, 2:00 PM in NY

  it("last_7d is a rolling window ending today", () => {
    const p = resolveRelativePeriod("last_7d", NY, now);
    expect(p.startDate).toBe("2026-08-08");
    expect(p.endDate).toBe("2026-08-14");
  });
  it("last_full_week is the most recent complete Mon–Sun", () => {
    const p = resolveRelativePeriod("last_full_week", NY, now);
    expect(p.startDate).toBe("2026-08-03");
    expect(p.endDate).toBe("2026-08-09");
  });
  it("last_full_month is the previous calendar month", () => {
    const p = resolveRelativePeriod("last_full_month", NY, now);
    expect(p.startDate).toBe("2026-07-01");
    expect(p.endDate).toBe("2026-07-31");
  });
  it("mtd / qtd / ytd anchor at local period starts", () => {
    expect(resolveRelativePeriod("mtd", NY, now).startDate).toBe("2026-08-01");
    expect(resolveRelativePeriod("qtd", NY, now).startDate).toBe("2026-07-01");
    expect(resolveRelativePeriod("ytd", NY, now).startDate).toBe("2026-01-01");
  });
  it("respects the timezone's calendar, not UTC's", () => {
    // 2026-08-15T03:00Z is still Aug 14 in New York.
    const lateNow = new Date("2026-08-15T03:00:00Z");
    expect(localDateString(lateNow, NY)).toBe("2026-08-14");
    expect(resolveRelativePeriod("last_7d", NY, lateNow).endDate).toBe("2026-08-14");
  });
});

describe("shiftPeriod", () => {
  it("previous_period is the same length immediately preceding", () => {
    const p = localDateRangeUtc("2026-08-08", "2026-08-14", NY);
    const prev = shiftPeriod(p, "previous_period", NY);
    expect(prev.startDate).toBe("2026-08-01");
    expect(prev.endDate).toBe("2026-08-07");
  });
  it("previous_year keeps local dates and clamps Feb 29", () => {
    const p = localDateRangeUtc("2028-02-29", "2028-02-29", NY); // 2028 is a leap year
    const prev = shiftPeriod(p, "previous_year", NY);
    expect(prev.startDate).toBe("2027-02-28");
    expect(prev.endDate).toBe("2027-02-28");
  });
});

describe("resolveTimeZone", () => {
  it("accepts valid zones and falls back on junk", () => {
    expect(resolveTimeZone("America/Chicago")).toBe("America/Chicago");
    expect(resolveTimeZone("Mars/Olympus_Mons")).toBe("America/New_York");
    expect(resolveTimeZone(undefined, "UTC")).toBe("UTC");
  });
});
