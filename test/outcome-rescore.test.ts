/** Structural guard: outcomes must trigger a rescore.
 *
 * The engagement and relationship components read replies and closed deals —
 * but neither event enqueued `score_lead`, so those points only landed when
 * something unrelated happened to rescore the school. These tests pin the
 * enqueue calls (with per-event dedupe keys, since `jobs_dedupe_ux` is
 * globally unique) so the wiring can't silently regress.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("outcome → rescore wiring", () => {
  it("a reply enqueues score_lead keyed per replied email", () => {
    const src = read("src/worker/reply-poller.ts");
    expect(src).toContain('"score_lead"');
    expect(src).toContain(":reply:");
  });

  it("closing a deal (won or lost) enqueues score_lead keyed per deal+stage", () => {
    const src = read("app/api/crm/deals/[id]/route.ts");
    expect(src).toContain('"score_lead"');
    expect(src).toContain(":deal:");
    // Keyed by target stage so a lost→reopened→won deal rescores again.
    expect(src).toMatch(/closed_won.*closed_lost|closed_lost.*closed_won/s);
  });
});
