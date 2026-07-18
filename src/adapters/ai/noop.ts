/** No-AI adapter: always returns no calls, so the pipeline's deterministic
 * fallback path runs. Useful for tenants that opt out of AI entirely and as
 * the safe default when a configured adapter is missing. */
import type { AIAdapter } from "./types";

export const noopAdapter: AIAdapter = {
  id: "noop",
  capabilities: { toolRouting: false, textGeneration: false },
  async routeTools() {
    return { calls: [], reason: "not_configured" as const };
  },
};
