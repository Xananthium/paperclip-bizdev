import { describe, expect, it } from "vitest";
import { isInTerritory, isValidUsStateCode } from "@/territory";

describe("isInTerritory", () => {
  it("treats undefined territoryStates as national — any state is in-territory", () => {
    expect(isInTerritory("CA", undefined)).toBe(true);
    expect(isInTerritory("TX", undefined)).toBe(true);
    expect(isInTerritory("WY", undefined)).toBe(true);
  });

  it("treats an empty territoryStates array as national — any state is in-territory", () => {
    expect(isInTerritory("CA", [])).toBe(true);
    expect(isInTerritory("TX", [])).toBe(true);
  });

  it("returns true when the state is a member of a configured territory", () => {
    expect(isInTerritory("IL", ["IL", "IN", "IA"])).toBe(true);
  });

  it("returns false when the state is not a member of a configured territory", () => {
    expect(isInTerritory("CA", ["IL", "IN", "IA"])).toBe(false);
  });

  it("is case-insensitive on the input state", () => {
    expect(isInTerritory("il", ["IL", "IN", "IA"])).toBe(true);
    expect(isInTerritory("Il", ["IL", "IN", "IA"])).toBe(true);
  });

  it("is case-insensitive on the configured territory list", () => {
    expect(isInTerritory("IL", ["il", "in", "ia"])).toBe(true);
    expect(isInTerritory("IL", ["Il", "In", "Ia"])).toBe(true);
  });

  it("returns true for a null or undefined state even with a configured territory", () => {
    expect(isInTerritory(null, ["IL", "IN", "IA"])).toBe(true);
    expect(isInTerritory(undefined, ["IL", "IN", "IA"])).toBe(true);
  });

  it("returns true for an empty-string state even with a configured territory", () => {
    expect(isInTerritory("", ["IL", "IN", "IA"])).toBe(true);
  });
});

describe("isValidUsStateCode", () => {
  it("returns true for a real 2-letter state code", () => {
    expect(isValidUsStateCode("CA")).toBe(true);
    expect(isValidUsStateCode("TX")).toBe(true);
    expect(isValidUsStateCode("DC")).toBe(true);
  });

  it("is case-insensitive", () => {
    expect(isValidUsStateCode("ca")).toBe(true);
    expect(isValidUsStateCode("Ca")).toBe(true);
  });

  it("trims surrounding whitespace before checking", () => {
    expect(isValidUsStateCode(" CA ")).toBe(true);
  });

  it("returns false for a code that isn't a real US state", () => {
    expect(isValidUsStateCode("ZZ")).toBe(false);
    expect(isValidUsStateCode("XX")).toBe(false);
  });

  it("returns false for an empty string", () => {
    expect(isValidUsStateCode("")).toBe(false);
  });

  it("returns false for a non-2-letter string", () => {
    expect(isValidUsStateCode("California")).toBe(false);
    expect(isValidUsStateCode("C")).toBe(false);
  });
});
