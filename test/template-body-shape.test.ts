/** Shape rules for template bodies.
 *
 * These caught a real one: the seeded variants opened with
 * "Hi {{contact_greeting}}," while the slot already resolves to "Hi Pat",
 * so every email in the batch would have started "Hi Hi Pat,". It rendered
 * fine, passed every other test, and was only visible by reading the actual
 * output — which is why the rule is now enforced here.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

/** Comments are stripped before matching: this file's own documentation
 * quotes the broken pattern as an example, and a test that fails on the
 * explanation of the bug is a test nobody will keep. */
const raw = readFileSync(
  path.join(process.cwd(), "scripts/seed-template-variants.ts"),
  "utf8",
);
const seed = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("seeded template bodies", () => {
  it("never prepend a greeting word — contact_greeting already contains one", () => {
    expect(seed).not.toMatch(/(Hi|Hello|Dear)\s*\{\{\s*contact_greeting/i);
  });

  it("every body carries the unsubscribe link and postal address", () => {
    const bodies = seed.match(/\{\{contact_greeting\}\},/g) ?? [];
    expect(bodies.length).toBeGreaterThan(0);
    // The shared FOOTER supplies both; if a variant stopped using it, the
    // counts would diverge.
    const footerUses = seed.match(/FOOTER,/g) ?? [];
    expect(footerUses.length).toBe(bodies.length);
    expect(seed).toContain("{{unsubscribe_url}}");
    expect(seed).toContain("{{sender_postal_address}}");
  });

  it("every body includes the evidence sentence exactly once", () => {
    // Split on the greeting that opens each body rather than on "body:",
    // which also appears in the interface declaration above the array.
    const bodies = seed.split("{{contact_greeting}},").slice(1);
    expect(bodies.length).toBe(6);
    for (const body of bodies) {
      const uses = body.split("FOOTER")[0].match(/\{\{signal_evidence_sentence\}\}/g) ?? [];
      expect(uses).toHaveLength(1);
    }
  });
});
