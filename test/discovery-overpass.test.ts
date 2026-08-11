import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import {
  parseCategory,
  discoverBusinesses,
  isChainOutlet,
  territoryAreaClause,
} from "../src/discovery/overpass";
import { parseTerritoryCode } from "../src/territory";

describe("parseCategory", () => {
  it("parses key=value selectors", () => {
    expect(parseCategory("shop=car_repair")).toEqual({ key: "shop", value: "car_repair" });
  });

  it("accepts a bare key (matches any value)", () => {
    expect(parseCategory("office")).toEqual({ key: "office", value: null });
  });

  it("rejects selectors that could inject Overpass QL", () => {
    // quotes, brackets, regex/operators, spaces — all refused
    expect(parseCategory('shop=car"];out;//')).toBeNull();
    expect(parseCategory("shop~repair")).toBeNull();
    expect(parseCategory("name=Acme Freight")).toBeNull();
    expect(parseCategory("")).toBeNull();
  });
});

describe("isChainOutlet", () => {
  // Client round 3 (Vectary, 2026-08-06): discovery surfaced Best Buy / Ashley
  // HomeStore branches — retail outlets of a chain, not the corporation that
  // buys anything. Chain outlets carry OSM brand tags; they are dropped for
  // every vertical.
  it("drops chain-branded outlets", () => {
    expect(isChainOutlet({ name: "Best Buy", brand: "Best Buy" })).toBe(true);
    expect(isChainOutlet({ name: "Trek Bicycle Madison", "brand:wikidata": "Q1067357" })).toBe(true);
  });

  it("keeps independent businesses and corporate offices", () => {
    expect(isChainOutlet({ name: "Lakeshore Furniture Works" })).toBe(false);
    expect(isChainOutlet({ name: "Trek Bicycle Corporation", office: "company" })).toBe(false);
    expect(isChainOutlet({ name: "Acme", brand: "  " })).toBe(false);
  });
});

describe("discnxt pack hunts specific categories, never bare keys", () => {
  // The chain-outlet lesson (findthem 6069566): a bare key like "shop"
  // matches every retail storefront on the map — Best Buy branches instead
  // of prospects. Every selector must be an explicit key=value pick.
  it("declares only key=value osmCategories, including the B2B office set", () => {
    const pack = JSON.parse(
      readFileSync(path.join(process.cwd(), "src/db/seed/packs/discnxt-merchants.json"), "utf8"),
    ) as { config: { discoveryHints: { osmCategories: string[] } } };
    const categories = pack.config.discoveryHints.osmCategories;
    expect(categories.length).toBeGreaterThan(0);
    for (const c of categories) expect(c, `bare key: ${c}`).toMatch(/^[a-z_]+=[a-z0-9_]+$/);
    expect(categories).toContain("office=company");
    expect(categories).toContain("craft=jeweller");
  });
});

describe("territoryAreaClause", () => {
  // Pure and offline — this pins the exact Overpass QL emitted per
  // territory kind without ever touching a mirror.
  it("emits an ISO3166-2 area for a subdivision", () => {
    expect(territoryAreaClause(parseTerritoryCode("US-WI"))).toBe(
      `area["ISO3166-2"="US-WI"]->.a;`,
    );
    expect(territoryAreaClause(parseTerritoryCode("de-by"))).toBe(
      `area["ISO3166-2"="DE-BY"]->.a;`,
    );
  });

  it("emits an admin_level=2 ISO3166-1 area for a whole country", () => {
    expect(territoryAreaClause(parseTerritoryCode("DE"))).toBe(
      `area["ISO3166-1"="DE"][admin_level=2]->.a;`,
    );
    expect(territoryAreaClause(parseTerritoryCode("gb"))).toBe(
      `area["ISO3166-1"="GB"][admin_level=2]->.a;`,
    );
  });

  it("falls back to the whole US for null (which is what an invalid code parses to)", () => {
    const invalid = parseTerritoryCode("not-a-code!!");
    expect(invalid).toBeNull();
    expect(territoryAreaClause(invalid)).toBe(`area["ISO3166-1"="US"][admin_level=2]->.a;`);
    expect(territoryAreaClause(null)).toBe(`area["ISO3166-1"="US"][admin_level=2]->.a;`);
  });
});

describe("discoverBusinesses (offline guards)", () => {
  it("returns empty with a reason when no category parses — never throws, never calls the network", async () => {
    const r = await discoverBusinesses(['name=Acme"];out;'], { state: "TX" });
    expect(r.candidates).toEqual([]);
    expect(r.health).toMatch(/no valid OSM categories/i);
  });

  it("returns empty for an empty category list", async () => {
    const r = await discoverBusinesses([], { state: "TX" });
    expect(r.candidates).toEqual([]);
    expect(r.problems.length).toBeGreaterThan(0);
  });

  it("accepts a canonical territory code and still fails offline-safe on bad categories", async () => {
    const r = await discoverBusinesses(['name=Acme"];out;'], { territory: "DE" });
    expect(r.candidates).toEqual([]);
    expect(r.ok).toBe(false);
    expect(r.health).toMatch(/no valid OSM categories/i);
  });

  it("notes an unparseable territory code as a problem (degrades to whole-US)", async () => {
    // Bad categories keep this offline; the territory problem is still
    // recorded before the early return.
    const r = await discoverBusinesses([], { territory: "not-a-code!!" });
    expect(r.candidates).toEqual([]);
    expect(r.problems.some((p) => /unparseable territory code/i.test(p))).toBe(true);
  });
});
