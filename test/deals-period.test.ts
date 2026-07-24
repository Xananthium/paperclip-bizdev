import { describe, expect, it } from "vitest";
import { getMonthBounds } from "@/deals/period";

describe("getMonthBounds", () => {
  it("computes inclusive start / exclusive end for a normal month", () => {
    const { start, end } = getMonthBounds("2026-03");
    expect(start).toBe("2026-03-01");
    expect(end).toBe("2026-04-01");
  });

  it("rolls December over into January of the next year for the exclusive end", () => {
    const { start, end } = getMonthBounds("2026-12");
    expect(start).toBe("2026-12-01");
    expect(end).toBe("2027-01-01");
  });

  it("handles January correctly (no underflow into the previous year)", () => {
    const { start, end } = getMonthBounds("2026-01");
    expect(start).toBe("2026-01-01");
    expect(end).toBe("2026-02-01");
  });

  it("throws a descriptive Error for a month number that doesn't exist (13)", () => {
    expect(() => getMonthBounds("2026-13")).toThrow(/Invalid period/);
  });

  it("throws for a single-digit month (missing leading zero)", () => {
    expect(() => getMonthBounds("2026-1")).toThrow(/Invalid period/);
  });

  it("throws for a non-numeric string", () => {
    expect(() => getMonthBounds("abc")).toThrow(/Invalid period/);
  });

  it("throws for an empty string", () => {
    expect(() => getMonthBounds("")).toThrow(/Invalid period/);
  });

  it("throws for a month of 00", () => {
    expect(() => getMonthBounds("2026-00")).toThrow(/Invalid period/);
  });
});
