/** Persona auto-matching — the rule set a wrong chip would quietly poison:
 * longest matched keyword wins ("industrial design" beats "design"),
 * primary tier breaks same-length ties, and NO GUESSING — no title or no
 * match is null, never a default persona. */
import { describe, expect, it } from "vitest";
import { matchPersona, type MatchablePersona } from "@/personas/match";

const P = (id: string, tier: "primary" | "secondary", kws: string[]): MatchablePersona => ({
  id,
  tier,
  titleKeywords: kws,
});

describe("matchPersona", () => {
  it("matches a simple title", () => {
    const list = [P("pd", "primary", ["product development"])];
    expect(matchPersona("Director of Product Development", list)?.id).toBe("pd");
  });

  it("the LONGEST matched keyword wins, not list order", () => {
    const list = [
      P("generic", "primary", ["design"]),
      P("specific", "secondary", ["industrial design"]),
    ];
    expect(matchPersona("Head of Industrial Design", list)?.id).toBe("specific");
  });

  it("primary tier breaks a same-length tie", () => {
    const list = [
      P("second", "secondary", ["producer"]),
      P("first", "primary", ["producer"]),
    ];
    expect(matchPersona("Senior Producer", list)?.id).toBe("first");
  });

  it("case-insensitive both ways", () => {
    const list = [P("ec", "primary", ["ECOMMERCE"])];
    expect(matchPersona("vp ecommerce", list)?.id).toBe("ec");
  });

  it("never guesses: no title, empty title, or no match → null", () => {
    const list = [P("pd", "primary", ["product development"])];
    expect(matchPersona(null, list)).toBeNull();
    expect(matchPersona("", list)).toBeNull();
    expect(matchPersona("Office Manager", list)).toBeNull();
  });

  it("empty keyword strings are ignored", () => {
    const list = [P("pd", "primary", ["", "  ", "product"])];
    expect(matchPersona("Product Lead", list)?.id).toBe("pd");
  });
});
