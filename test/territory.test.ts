import { describe, expect, it } from "vitest";
import {
  EU_UK_COUNTRIES,
  isInTerritory,
  isInTerritoryV2,
  isValidUsStateCode,
  parseTerritoryCode,
  pickDailyTerritory,
  resolveTenantTerritory,
} from "@/territory";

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

describe("parseTerritoryCode", () => {
  it("parses a hyphenated code as an ISO3166-2 subdivision", () => {
    expect(parseTerritoryCode("US-WI")).toEqual({
      kind: "subdivision",
      country: "US",
      subdivision: "WI",
    });
    expect(parseTerritoryCode("DE-BY")).toEqual({
      kind: "subdivision",
      country: "DE",
      subdivision: "BY",
    });
  });

  it("parses a bare 2-letter code as an ISO3166-1 country", () => {
    expect(parseTerritoryCode("DE")).toEqual({ kind: "country", country: "DE", subdivision: null });
    expect(parseTerritoryCode("GB")).toEqual({ kind: "country", country: "GB", subdivision: null });
  });

  it("uppercase-normalizes and trims", () => {
    expect(parseTerritoryCode("de-by")).toEqual({
      kind: "subdivision",
      country: "DE",
      subdivision: "BY",
    });
    expect(parseTerritoryCode(" gb ")).toEqual({ kind: "country", country: "GB", subdivision: null });
  });

  it("accepts alphanumeric subdivision suffixes of 1-3 chars (GB-ENG, FR-75)", () => {
    expect(parseTerritoryCode("GB-ENG")).toEqual({
      kind: "subdivision",
      country: "GB",
      subdivision: "ENG",
    });
    expect(parseTerritoryCode("FR-75")).toEqual({
      kind: "subdivision",
      country: "FR",
      subdivision: "75",
    });
  });

  it("rejects anything outside the grammar", () => {
    expect(parseTerritoryCode("")).toBeNull();
    expect(parseTerritoryCode("USA")).toBeNull();
    expect(parseTerritoryCode("U")).toBeNull();
    expect(parseTerritoryCode("US-")).toBeNull();
    expect(parseTerritoryCode("US-ABCD")).toBeNull();
    expect(parseTerritoryCode("USA-WI")).toBeNull();
    expect(parseTerritoryCode("US_WI")).toBeNull();
    expect(parseTerritoryCode("US-W I")).toBeNull();
  });
});

describe("resolveTenantTerritory", () => {
  it("returns territoryCodes verbatim when set and non-empty", () => {
    expect(resolveTenantTerritory({ territoryCodes: ["DE", "US-WI"] })).toEqual(["DE", "US-WI"]);
  });

  it("prefers territoryCodes over territoryStates", () => {
    expect(
      resolveTenantTerritory({ territoryCodes: ["DE"], territoryStates: ["WI", "IL"] }),
    ).toEqual(["DE"]);
  });

  it("upgrades legacy territoryStates to US-XX when codes are absent or empty", () => {
    expect(resolveTenantTerritory({ territoryStates: ["WI", "il"] })).toEqual(["US-WI", "US-IL"]);
    expect(
      resolveTenantTerritory({ territoryCodes: [], territoryStates: ["WI"] }),
    ).toEqual(["US-WI"]);
  });

  it("returns [] (everywhere) when neither field is set", () => {
    expect(resolveTenantTerritory({})).toEqual([]);
    expect(resolveTenantTerritory({ territoryCodes: [], territoryStates: [] })).toEqual([]);
  });
});

describe("isInTerritoryV2", () => {
  it("empty codes = everywhere", () => {
    expect(isInTerritoryV2("DE", "BY", [])).toBe(true);
    expect(isInTerritoryV2(null, null, [])).toBe(true);
  });

  it("treats a NULL country as US (legacy rows predate schools.country)", () => {
    expect(isInTerritoryV2(null, "WI", ["US-WI"])).toBe(true);
    expect(isInTerritoryV2(null, "WI", ["US"])).toBe(true);
    expect(isInTerritoryV2(null, "WI", ["DE"])).toBe(false);
  });

  it("a country entry matches any region in that country", () => {
    expect(isInTerritoryV2("DE", "BY", ["DE"])).toBe(true);
    expect(isInTerritoryV2("DE", "NW", ["DE"])).toBe(true);
    expect(isInTerritoryV2("DE", null, ["DE"])).toBe(true);
    expect(isInTerritoryV2("GB", "ENG", ["DE"])).toBe(false);
  });

  it("a subdivision entry requires country AND region to match", () => {
    expect(isInTerritoryV2("DE", "BY", ["DE-BY"])).toBe(true);
    expect(isInTerritoryV2("DE", "NW", ["DE-BY"])).toBe(false);
    expect(isInTerritoryV2("US", "WI", ["DE-BY"])).toBe(false);
  });

  it("compares regions case-insensitively", () => {
    expect(isInTerritoryV2("DE", "by", ["DE-BY"])).toBe(true);
    expect(isInTerritoryV2(null, "wi", ["US-WI"])).toBe(true);
  });

  it("never flags an unknown region out when the country has a subdivision entry", () => {
    // Same stance the legacy isInTerritory took for a null state.
    expect(isInTerritoryV2("US", null, ["US-WI"])).toBe(true);
    expect(isInTerritoryV2(null, "", ["US-WI"])).toBe(true);
  });

  it("skips unparseable entries rather than matching them", () => {
    expect(isInTerritoryV2("US", "WI", ["not-a-code!!"])).toBe(false);
    expect(isInTerritoryV2("US", "WI", ["not-a-code!!", "US-WI"])).toBe(true);
  });

  it("DE collision: bare DE in territoryCodes is Germany, DE in territoryStates is Delaware", () => {
    // New field: ["DE"] = Germany. Matches German rows, not US Delaware.
    const germany = resolveTenantTerritory({ territoryCodes: ["DE"] });
    expect(isInTerritoryV2("DE", "BY", germany)).toBe(true);
    expect(isInTerritoryV2(null, "DE", germany)).toBe(false); // legacy Delaware row
    expect(isInTerritoryV2("US", "DE", germany)).toBe(false);

    // Legacy field: ["DE"] = Delaware, upgraded to US-DE. Matches US region
    // DE, never Germany.
    const delaware = resolveTenantTerritory({ territoryStates: ["DE"] });
    expect(delaware).toEqual(["US-DE"]);
    expect(isInTerritoryV2(null, "DE", delaware)).toBe(true);
    expect(isInTerritoryV2("US", "de", delaware)).toBe(true);
    expect(isInTerritoryV2("DE", "BY", delaware)).toBe(false);
  });
});

describe("pickDailyTerritory rotation", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const mixed = ["US-WI", "DE", "GB", "US-IL"];

  it("is deterministic — the same instant always picks the same entry", () => {
    const now = Date.parse("2026-08-07T12:00:00Z");
    expect(pickDailyTerritory(mixed, now)).toBe(pickDailyTerritory(mixed, now));
    // Any two instants on the same UTC day agree.
    expect(pickDailyTerritory(mixed, now)).toBe(pickDailyTerritory(mixed, now + 60_000));
  });

  it("walks the whole mixed list over consecutive days", () => {
    const start = Date.parse("2026-08-07T12:00:00Z");
    const picks = new Set(
      Array.from({ length: mixed.length }, (_, i) => pickDailyTerritory(mixed, start + i * DAY)),
    );
    expect(picks).toEqual(new Set(mixed));
  });

  it("advances by exactly one entry per day", () => {
    const start = Date.parse("2026-08-07T12:00:00Z");
    const today = pickDailyTerritory(mixed, start)!;
    const tomorrow = pickDailyTerritory(mixed, start + DAY)!;
    expect((mixed.indexOf(today) + 1) % mixed.length).toBe(mixed.indexOf(tomorrow));
  });

  it("returns null for an empty list", () => {
    expect(pickDailyTerritory([], Date.now())).toBeNull();
  });
});

describe("EU_UK_COUNTRIES catalog", () => {
  it("holds the 27 EU members plus GB, all parseable as bare country codes", () => {
    expect(EU_UK_COUNTRIES).toHaveLength(28);
    expect(EU_UK_COUNTRIES.map((c) => c.code)).toContain("GB");
    expect(EU_UK_COUNTRIES.map((c) => c.code)).toContain("DE");
    for (const c of EU_UK_COUNTRIES) {
      expect(parseTerritoryCode(c.code)).toEqual({
        kind: "country",
        country: c.code,
        subdivision: null,
      });
    }
    // No duplicates.
    expect(new Set(EU_UK_COUNTRIES.map((c) => c.code)).size).toBe(28);
  });
});

import { pickDailyTerritories } from "../src/territory";

describe("pickDailyTerritories block rotation", () => {
  const codes = ["US-WI", "US-MN", "DE", "GB", "FR", "NL", "US-OH"];

  it("returns a consecutive wrapped block, deterministic within a day", () => {
    const now = Date.parse("2026-08-07T15:00:00Z");
    const block = pickDailyTerritories(codes, 3, now);
    expect(block).toHaveLength(3);
    expect(block).toEqual(pickDailyTerritories(codes, 3, now + 60_000));
    // Entries are consecutive in rotation order (wrapping).
    const start = codes.indexOf(block[0]);
    expect(block[1]).toBe(codes[(start + 1) % codes.length]);
    expect(block[2]).toBe(codes[(start + 2) % codes.length]);
  });

  it("caps at the territory size and floors at 1", () => {
    expect(pickDailyTerritories(codes, 99, 0)).toHaveLength(codes.length);
    expect(pickDailyTerritories(codes, 0, 0)).toHaveLength(1);
    expect(pickDailyTerritories([], 4, 0)).toEqual([]);
  });

  it("consecutive days advance the block so the territory gets covered", () => {
    const day = 24 * 60 * 60 * 1000;
    const t0 = Date.parse("2026-08-07T15:00:00Z");
    const seen = new Set<string>();
    for (let d = 0; d < codes.length; d++) {
      for (const c of pickDailyTerritories(codes, 2, t0 + d * day)) seen.add(c);
    }
    expect(seen.size).toBe(codes.length);
  });
});
