import { describe, expect, it } from "vitest";
import {
  needsEventRescore,
  EVENT_RESCORE_PAST_WINDOW_DAYS,
} from "@/scoring/event-rescore-selectors";

const NOW = new Date("2026-07-31T12:00:00Z");

describe("needsEventRescore", () => {
  it("is true for an upcoming event", () => {
    expect(needsEventRescore({ eventDate: "2026-09-01" }, NOW)).toBe(true);
  });

  it("is true on the event day itself (daysOut 0)", () => {
    expect(needsEventRescore({ eventDate: "2026-07-31" }, NOW)).toBe(true);
  });

  it("is true the day after the event ends — decay has started", () => {
    expect(needsEventRescore({ eventDate: "2026-07-30" }, NOW)).toBe(true);
  });

  it("is true exactly at the past-window boundary (inclusive)", () => {
    expect(EVENT_RESCORE_PAST_WINDOW_DAYS).toBe(60);
    expect(needsEventRescore({ eventDate: "2026-06-01" }, NOW)).toBe(true); // 60 days
  });

  it("is false one day past the window — residual weight is below rounding", () => {
    expect(needsEventRescore({ eventDate: "2026-05-31" }, NOW)).toBe(false); // 61 days
  });

  it("judges a multi-day event by its endDate", () => {
    // eventDate long past, but endDate keeps it upcoming...
    expect(
      needsEventRescore({ eventDate: "2026-07-01", endDate: "2026-08-05" }, NOW),
    ).toBe(true);
    // ...and the past window counts from endDate too.
    expect(
      needsEventRescore({ eventDate: "2026-05-01", endDate: "2026-06-01" }, NOW),
    ).toBe(true); // ended 60 days ago
    expect(
      needsEventRescore({ eventDate: "2026-05-01", endDate: "2026-05-31" }, NOW),
    ).toBe(false); // ended 61 days ago
  });
});
