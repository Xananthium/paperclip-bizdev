/** Structural guard for the unified draft gate.
 *
 * There used to be TWO score thresholds in series: `draftScoreThreshold`
 * (default 30, Branding page) gated build_summary before
 * `minLeadScoreToDraft` (Outreach page, live preview) ever ran — so tuning
 * the visible slider below 30 did nothing. Both pipeline gates must read the
 * same setting through the same helpers, and the legacy key must not creep
 * back into any runtime path (the migration script is the one allowed
 * mention).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("unified draft gate", () => {
  it("build_summary gates on minLeadScoreToDraft via the shared helpers", () => {
    const src = read("src/pipeline/steps/build-summary.ts");
    expect(src).toContain("minLeadScoreToDraft");
    expect(src).toContain("meetsDraftThreshold");
    expect(src).toContain("normalizeThreshold");
  });

  it("draft_email gates on the same setting", () => {
    const src = read("src/pipeline/steps/draft-email.ts");
    expect(src).toContain("minLeadScoreToDraft");
    expect(src).toContain("meetsDraftThreshold");
  });

  it("the legacy draftScoreThreshold key is gone from runtime code", () => {
    // grep the tracked source tree; only the one-time migration script may
    // reference the legacy key.
    const out = execFileSync(
      "git",
      ["grep", "-l", "draftScoreThreshold", "--", "src", "app", "scripts"],
      { cwd: root, encoding: "utf8" },
    )
      .split("\n")
      .filter(Boolean);
    expect(out).toEqual(["scripts/unify-draft-threshold.ts"]);
  });
});
