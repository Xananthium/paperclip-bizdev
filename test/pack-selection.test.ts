/** PACK_KEY selects the active vertical pack (findthem convergence port).
 * The default MUST stay esports-simracing: the live deployment runs with no
 * PACK_KEY in its env, and a changed default would silently swap the
 * vertical under it.
 *
 * The db mock returns no rows, so getPack throws "<key> pack not seeded" —
 * which is exactly the selected key, asserted without reaching into drizzle
 * query internals. */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/db/client", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => Promise.resolve([]),
      }),
    }),
  },
  sql: {},
}));

import { getPack } from "@/pipeline/steps/shared";

afterEach(() => {
  delete process.env.PACK_KEY;
});

describe("getPack — PACK_KEY selection", () => {
  it("defaults to esports-simracing when PACK_KEY is unset", async () => {
    delete process.env.PACK_KEY;
    await expect(getPack()).rejects.toThrow("esports-simracing pack not seeded");
  });

  it("selects the PACK_KEY vertical when set", async () => {
    process.env.PACK_KEY = "discnxt-merchants";
    await expect(getPack()).rejects.toThrow("discnxt-merchants pack not seeded");
  });
});
