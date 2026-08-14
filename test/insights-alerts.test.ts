/** Alert evaluation rules + schedule next-run math. */
import { describe, expect, it } from "vitest";
import { breaches, inCooldown, shouldTrigger } from "../src/insights/alerts";
import { nextScheduleRun } from "../src/insights/time";

const NY = "America/New_York";
const base = {
  comparator: "gte" as const,
  threshold: "0.05",
  cooldownHours: 24,
  lastTriggeredAt: null,
  enabled: true,
};

describe("breaches / cooldown / shouldTrigger", () => {
  it("null values never breach (no data is not an incident)", () => {
    expect(breaches(null, base)).toBe(false);
  });
  it("gte and lte comparators work in native units", () => {
    expect(breaches(0.06, base)).toBe(true);
    expect(breaches(0.04, base)).toBe(false);
    expect(breaches(0.04, { comparator: "lte", threshold: "0.05" })).toBe(true);
  });
  it("cooldown suppresses re-fires until the window passes", () => {
    const now = new Date("2026-08-14T12:00:00Z");
    const recent = { ...base, lastTriggeredAt: new Date("2026-08-14T00:00:00Z") };
    expect(inCooldown(recent, now)).toBe(true);
    expect(shouldTrigger(0.5, recent, now)).toBe(false);
    const stale = { ...base, lastTriggeredAt: new Date("2026-08-13T10:00:00Z") };
    expect(shouldTrigger(0.5, stale, now)).toBe(true);
  });
  it("disabled alerts never fire", () => {
    expect(shouldTrigger(1, { ...base, enabled: false }, new Date())).toBe(false);
  });
});

describe("nextScheduleRun", () => {
  const after = new Date("2026-08-14T18:00:00Z"); // Fri Aug 14, 2:00 PM NY

  it("daily: today if the hour is still ahead, else tomorrow", () => {
    const evening = nextScheduleRun({ cadence: "daily", hourLocal: 20, weekday: null, dayOfMonth: null }, NY, after);
    expect(evening.toISOString()).toBe("2026-08-15T00:00:00.000Z"); // 8 PM EDT
    const morning = nextScheduleRun({ cadence: "daily", hourLocal: 8, weekday: null, dayOfMonth: null }, NY, after);
    expect(morning.toISOString()).toBe("2026-08-15T12:00:00.000Z"); // tomorrow 8 AM EDT
  });
  it("weekly lands on the ISO weekday", () => {
    const monday = nextScheduleRun({ cadence: "weekly", hourLocal: 8, weekday: 1, dayOfMonth: null }, NY, after);
    expect(monday.toISOString()).toBe("2026-08-17T12:00:00.000Z"); // Mon Aug 17, 8 AM EDT
  });
  it("monthly lands on the day-of-month, rolling to next month when past", () => {
    const first = nextScheduleRun({ cadence: "monthly", hourLocal: 8, weekday: null, dayOfMonth: 1 }, NY, after);
    expect(first.toISOString()).toBe("2026-09-01T12:00:00.000Z");
  });
  it("always strictly after the anchor", () => {
    const slot = nextScheduleRun({ cadence: "daily", hourLocal: 8, weekday: null, dayOfMonth: null }, NY, after);
    expect(slot.getTime()).toBeGreaterThan(after.getTime());
  });
});
