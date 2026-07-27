import { describe, expect, it } from "vitest";
import { daysOut, isUpcoming, partitionRaceEvents } from "@/events/split";

// Fixed clock: mid-day UTC so date-truncation actually matters.
const TODAY = new Date("2026-07-27T15:30:00Z");

describe("daysOut", () => {
  it("is 0 for an event today regardless of time-of-day", () => {
    expect(daysOut("2026-07-27", TODAY)).toBe(0);
  });

  it("counts calendar days forward and backward", () => {
    expect(daysOut("2026-07-28", TODAY)).toBe(1);
    expect(daysOut("2026-08-27", TODAY)).toBe(31);
    expect(daysOut("2026-07-25", TODAY)).toBe(-2);
  });
});

describe("isUpcoming", () => {
  it("keeps a single-day event upcoming through its own day", () => {
    expect(isUpcoming({ eventDate: "2026-07-27" }, TODAY)).toBe(true);
    expect(isUpcoming({ eventDate: "2026-07-26" }, TODAY)).toBe(false);
  });

  it("keeps a multi-day event upcoming through its END date", () => {
    expect(isUpcoming({ eventDate: "2026-07-25", endDate: "2026-07-28" }, TODAY)).toBe(true);
    expect(isUpcoming({ eventDate: "2026-07-24", endDate: "2026-07-26" }, TODAY)).toBe(false);
  });
});

describe("partitionRaceEvents", () => {
  const rows = [
    { id: "past-old", eventDate: "2026-06-01", endDate: null },
    { id: "past-recent", eventDate: "2026-07-20", endDate: null },
    { id: "live-multiday", eventDate: "2026-07-26", endDate: "2026-07-29" },
    { id: "next-month", eventDate: "2026-08-15", endDate: null },
    { id: "this-week", eventDate: "2026-07-30", endDate: null },
  ];

  it("splits on the event's last day and sorts each side correctly", () => {
    const { upcoming, past } = partitionRaceEvents(rows, TODAY);
    // Upcoming: soonest first — the live multi-day event leads.
    expect(upcoming.map((r) => r.id)).toEqual(["live-multiday", "this-week", "next-month"]);
    // Past: most recent first.
    expect(past.map((r) => r.id)).toEqual(["past-recent", "past-old"]);
  });

  it("handles an empty list", () => {
    expect(partitionRaceEvents([], TODAY)).toEqual({ upcoming: [], past: [] });
  });
});
