import { describe, expect, it } from "vitest";
import {
  buyerIntentEnabled,
  effectiveIntentFilter,
  hasFeature,
  parseIntentFilter,
} from "@/entitlements";

const ON = { features: { buyerIntent: true } };
const OFF = { features: { buyerIntent: false } };
const UNSET = {};

describe("hasFeature / buyerIntentEnabled", () => {
  it("defaults buyer intent to OFF when never granted — it is sold, not assumed", () => {
    expect(buyerIntentEnabled(UNSET)).toBe(false);
    expect(buyerIntentEnabled(undefined)).toBe(false);
    expect(buyerIntentEnabled(null)).toBe(false);
    expect(buyerIntentEnabled({ features: {} })).toBe(false);
  });

  it("honours an explicit grant and an explicit revoke", () => {
    expect(buyerIntentEnabled(ON)).toBe(true);
    expect(buyerIntentEnabled(OFF)).toBe(false);
  });

  it("reads the same answer through the generic accessor", () => {
    expect(hasFeature(ON, "buyerIntent")).toBe(true);
    expect(hasFeature(UNSET, "buyerIntent")).toBe(false);
  });

  it("ignores a non-boolean value rather than coercing it", () => {
    // A truthy string must not silently grant a paid feature.
    expect(buyerIntentEnabled({ features: { buyerIntent: "yes" as never } })).toBe(false);
  });
});

describe("parseIntentFilter", () => {
  it("accepts the two real values and defaults everything else to all", () => {
    expect(parseIntentFilter("with")).toBe("with");
    expect(parseIntentFilter("without")).toBe("without");
    expect(parseIntentFilter("garbage")).toBe("all");
    expect(parseIntentFilter(undefined)).toBe("all");
  });
});

describe("effectiveIntentFilter", () => {
  it("applies the requested filter when the tenant has the feature", () => {
    expect(effectiveIntentFilter("with", ON)).toBe("with");
    expect(effectiveIntentFilter("without", ON)).toBe("without");
  });

  it("collapses to all when the feature is off, rather than showing an empty list", () => {
    expect(effectiveIntentFilter("with", OFF)).toBe("all");
    expect(effectiveIntentFilter("without", UNSET)).toBe("all");
  });
});
