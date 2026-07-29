import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The sponsor draft gate, asserted on the source.
 *
 * A behavioural test would need the whole pipeline (school, lead, contact,
 * templates, connection) stood up in a database. What actually has to hold
 * is narrower and structural: the company check must come BEFORE the
 * template is chosen, because that choice is a hardcoded binary on one
 * education signal and a company falls into the "no esports programme yet"
 * branch — which would open an email to a marketing manager by remarking
 * that their company has no esports programme.
 *
 * Sending is armed. This guards the ordering, so the gate cannot be moved
 * below the template pick by a later edit without a test failing. */
const SOURCE = readFileSync(
  join(__dirname, "..", "src", "pipeline", "steps", "draft-email.ts"),
  "utf8",
);

describe("sponsor draft gate", () => {
  it("returns early for a company account", () => {
    expect(SOURCE).toContain('school.type === "company"');
  });

  it("stands down before a school template is chosen", () => {
    const gate = SOURCE.indexOf('school.type === "company"');
    // The code, not the comment above the gate that names the same
    // template — the first search matched the explanation, not the branch.
    const templatePick = SOURCE.indexOf("const templateKey = hasEsports");
    expect(gate).toBeGreaterThan(-1);
    expect(templatePick).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(templatePick);
  });

  it("is a skip, not a disqualification", () => {
    // These are wanted prospects; they become eligible as soon as sponsor
    // templates exist. Nothing here may write to the disqualification
    // columns.
    const gateBlock = SOURCE.slice(
      SOURCE.indexOf('school.type === "company"'),
      SOURCE.indexOf("const contact = await sendableContact"),
    );
    expect(gateBlock).not.toContain("disqualified");
    expect(gateBlock).toContain("no_sponsor_template");
  });
});
