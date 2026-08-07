import { describe, expect, it } from "vitest";
import { buildReachSystemPrompt, REACH_SYSTEM_PROMPT } from "@/agent/reach-system-prompt";

describe("REACH_SYSTEM_PROMPT", () => {
  it("is a non-empty string mentioning REACH", () => {
    expect(typeof REACH_SYSTEM_PROMPT).toBe("string");
    expect(REACH_SYSTEM_PROMPT.length).toBeGreaterThan(0);
    expect(REACH_SYSTEM_PROMPT).toContain("REACH");
  });

  it("has no leftover bracket placeholders", () => {
    expect(/\[[A-Z ]+\]/.test(REACH_SYSTEM_PROMPT)).toBe(false);
  });
});

describe("buildReachSystemPrompt", () => {
  it("no brief, no product name → byte-identical to the live esports prompt", () => {
    // The no-op contract: a pack without config.reachBrief (esports-simracing)
    // must produce EXACTLY the pre-pack prompt.
    expect(buildReachSystemPrompt()).toBe(REACH_SYSTEM_PROMPT);
    expect(buildReachSystemPrompt(null)).toBe(REACH_SYSTEM_PROMPT);
    expect(REACH_SYSTEM_PROMPT).toContain("**our team**");
    expect(REACH_SYSTEM_PROMPT).toContain("turnkey sim racing esports programs");
  });

  it("a pack brief replaces the vertical opener wholesale", () => {
    const prompt = buildReachSystemPrompt(
      {
        provides: "browser-based interactive 3D and AR",
        audience: "product teams at physical-product companies",
        helpWith: "making complex products reviewable in the browser",
      },
      "Vectary",
    );
    expect(prompt).toContain("**the Vectary team**");
    expect(prompt).toContain("**browser-based interactive 3D and AR**");
    expect(prompt).not.toContain("sim racing");
    // Same method body either way.
    expect(prompt).toContain("REACH");
  });
});
