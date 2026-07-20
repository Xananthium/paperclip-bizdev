import path from "node:path";
import { defineConfig } from "vitest/config";

/** Unit tests only. Nothing here opens a socket or a database connection:
 * every reader is exercised against a fixture with global fetch stubbed and
 * `@/db/client` mocked. A test that hit the live feeds would reintroduce
 * exactly the third-party flakiness these tests exist to detect. */
export default defineConfig({
  resolve: {
    // Mirrors tsconfig.json "paths": { "@/*": ["./src/*"] }.
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // Replaces global fetch with a thrower, so an unstubbed request fails
    // loudly instead of silently reaching a live third-party endpoint.
    setupFiles: ["./test/setup.ts"],
    // Each file mocks node:fs / @/db/client differently; isolation keeps
    // module-level caches (ipedsIndex, rate-limit maps) from leaking.
    isolate: true,
  },
});
