import { describe, expect, it } from "vitest";
import {
  DEFAULT_MIN_LEAD_SCORE,
  meetsDraftThreshold,
  normalizeThreshold,
} from "@/scoring/threshold";

describe("normalizeThreshold", () => {
  it("defaults to the gate being off when unset", () => {
    expect(normalizeThreshold(undefined)).toBe(DEFAULT_MIN_LEAD_SCORE);
    expect(normalizeThreshold(null)).toBe(0);
  });

  it("clamps to 0-100", () => {
    expect(normalizeThreshold(-20)).toBe(0);
    expect(normalizeThreshold(140)).toBe(100);
  });

  it("rounds a fractional threshold", () => {
    expect(normalizeThreshold(69.6)).toBe(70);
  });

  it("ignores a non-finite value rather than gating on NaN", () => {
    expect(normalizeThreshold(Number.NaN)).toBe(0);
  });
});

describe("meetsDraftThreshold", () => {
  it("lets everything through when the gate is off", () => {
    expect(meetsDraftThreshold(0, 0)).toBe(true);
    expect(meetsDraftThreshold(12, undefined)).toBe(true);
    expect(meetsDraftThreshold(null, 0)).toBe(true);
  });

  it("is inclusive at the bar", () => {
    expect(meetsDraftThreshold(45, 45)).toBe(true);
  });

  it("blocks a lead below the bar", () => {
    // Kettering scored 49 on the live board; a 70 bar blocks it.
    expect(meetsDraftThreshold(49, 70)).toBe(false);
  });

  it("never guesses in favour of sending for an unscored lead", () => {
    expect(meetsDraftThreshold(null, 40)).toBe(false);
    expect(meetsDraftThreshold(undefined, 40)).toBe(false);
  });

  it("treats an out-of-range threshold as its clamped value", () => {
    expect(meetsDraftThreshold(80, 500)).toBe(false);
    expect(meetsDraftThreshold(80, -5)).toBe(true);
  });
});
