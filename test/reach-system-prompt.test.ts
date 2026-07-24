import { describe, expect, it } from "vitest";
import { REACH_SYSTEM_PROMPT } from "@/agent/reach-system-prompt";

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
