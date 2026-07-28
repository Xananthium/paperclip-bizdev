/** Every enrichment tool must have a tactic, and every tactic a tool.
 *
 * The dispatch used to be an if/else chain ending in `else → sitemap`, so a
 * tool name with no branch ran the wrong tactic silently. That was harmless
 * only because no such name existed; the moment a tactic was added it would
 * have become a real bug that produced plausible-looking results.
 *
 * The implementation now uses `satisfies Record<EnrichmentToolName, …>`, so
 * a missing tactic is a compile error. This test covers the other direction
 * — the router being offered a tool the fallback order never runs — and the
 * agreement between the three places a tool has to be declared.
 */
import { describe, expect, it } from "vitest";
import {
  ENRICHMENT_FALLBACK_ORDER,
  enrichmentToolSchemas,
  enrichmentToolSpecs,
} from "@/pipeline/tools";

const schemaNames = Object.keys(enrichmentToolSchemas).sort();

describe("tool declarations agree", () => {
  it("every schema has a spec offered to the router", () => {
    expect(enrichmentToolSpecs.map((s) => s.name).sort()).toEqual(schemaNames);
  });

  it("every schema appears exactly once in the fallback order", () => {
    expect([...ENRICHMENT_FALLBACK_ORDER].sort()).toEqual(schemaNames);
    expect(new Set(ENRICHMENT_FALLBACK_ORDER).size).toBe(ENRICHMENT_FALLBACK_ORDER.length);
  });

  it("gives up last — mark_exhausted is the final resort", () => {
    expect(ENRICHMENT_FALLBACK_ORDER.at(-1)).toBe("mark_exhausted");
  });

  it("tries the athletics domain first", () => {
    // For a college the coaches are on the athletics site, and that host is
    // frequently reachable when the school's own domain refuses us.
    expect(ENRICHMENT_FALLBACK_ORDER[0]).toBe("crawl_athletics_domain");
  });
});

describe("router-facing specs stay terse", () => {
  it("keeps every description to one sentence", () => {
    // The 26M Needle router degrades to [] on long tool descriptions.
    for (const spec of enrichmentToolSpecs) {
      expect(spec.description.length).toBeLessThan(120);
      expect(spec.description.split(". ").length).toBeLessThanOrEqual(1);
    }
  });

  it("declares parameters as an object schema for every tool", () => {
    for (const spec of enrichmentToolSpecs) {
      expect(spec.parameters).toMatchObject({ type: "object" });
    }
  });
});
