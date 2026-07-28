/** Variant selection.
 *
 * The whole point is that a hundred emails are not a hundred copies of one
 * string — but variety is worthless if it is not reproducible. A rep who
 * reads a draft, walks away, and comes back must find the same email, and a
 * cancelled-and-regenerated draft must not silently change its pitch.
 */
import { describe, expect, it } from "vitest";
import { pickFor, pickIndex, stableHash } from "@/templates/variants";

describe("stableHash", () => {
  it("is deterministic", () => {
    expect(stableHash("lead-1")).toBe(stableHash("lead-1"));
  });

  it("differs for different inputs", () => {
    expect(stableHash("lead-1")).not.toBe(stableHash("lead-2"));
  });

  it("always returns a non-negative 32-bit integer", () => {
    for (const seed of ["", "a", "lead-999", "x".repeat(200), "🙂"]) {
      const h = stableHash(seed);
      expect(Number.isInteger(h)).toBe(true);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(2 ** 32);
    }
  });
});

describe("pickIndex", () => {
  it("stays inside the range", () => {
    for (let i = 0; i < 200; i++) {
      const idx = pickIndex(`lead-${i}`, 3);
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThan(3);
    }
  });

  it("returns 0 rather than NaN for an empty set", () => {
    expect(pickIndex("lead-1", 0)).toBe(0);
    expect(pickIndex("lead-1", -5)).toBe(0);
  });

  it("spreads reasonably evenly across three options", () => {
    const counts = [0, 0, 0];
    for (let i = 0; i < 600; i++) counts[pickIndex(`lead-${i}`, 3)]++;
    // Every variant must actually get used; a "random" pick that always
    // lands on one option is the bug this guards.
    for (const c of counts) expect(c).toBeGreaterThan(100);
  });
});

describe("pickFor", () => {
  const options = ["a", "b", "c"];

  it("is stable for the same seed", () => {
    const first = pickFor("lead-abc", options);
    for (let i = 0; i < 20; i++) expect(pickFor("lead-abc", options)).toBe(first);
  });

  it("returns undefined for no options rather than throwing", () => {
    expect(pickFor("lead-abc", [])).toBeUndefined();
  });

  it("salts independently, so template and evidence do not move together", () => {
    // Without a salt, one lead would always get template N AND phrasing N,
    // collapsing 3x3 possible emails back down to 3.
    const pairs = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const seed = `lead-${i}`;
      pairs.add(`${pickFor(seed, options, "template")}${pickFor(seed, options, "evidence")}`);
    }
    expect(pairs.size).toBeGreaterThan(options.length);
  });
});
