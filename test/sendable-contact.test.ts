/** THE SEND-PATH SAFETY INVARIANT. Do not delete this file.
 *
 * `sendableContact` is the single gate between a row in `contacts` and an
 * email being drafted to a real person at a real school. Everything else in
 * the enrichment path can be wrong and the cost is a wasted crawl; if this
 * function is wrong, the cost is outreach to an address we guessed.
 *
 * Three properties are load-bearing and each is pinned below:
 *   1. `emailConfidence: "inferred"` is NEVER sendable. The `inferred` lane
 *      exists so a future external provider can write candidates without
 *      those candidates silently becoming sends. Nothing produces `inferred`
 *      today, which is exactly why the guard needs a test now — the day
 *      something does, this is what stops it.
 *   2. Generic inboxes (admissions@, info@ …) are never sendable. A real
 *      draft once went to admissions@ and read as spam.
 *   3. A contact with a title wins over one without, so the draft goes to a
 *      named human rather than whoever was extracted first.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));

vi.mock("@/db/client", () => ({
  sql: {},
  db: { select: () => ({ from: () => ({ where: async () => state.rows }) }) },
}));

import { sendableContact } from "@/pipeline/steps/shared";

const TENANT = "11111111-1111-1111-1111-111111111111";
const SCHOOL = "22222222-2222-2222-2222-222222222222";

function contact(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "c1",
    tenantId: TENANT,
    schoolId: SCHOOL,
    name: "Jane Smith",
    title: null,
    email: "jsmith@example.edu",
    emailConfidence: "found",
    sourceUrl: "https://example.edu/staff",
    ...over,
  };
}

beforeEach(() => {
  state.rows = [];
});

describe("sendableContact — inferred is never sendable", () => {
  it("rejects an inferred contact even when everything else is perfect", async () => {
    state.rows = [contact({ emailConfidence: "inferred", title: "Esports Coach" })];
    expect(await sendableContact(TENANT, SCHOOL)).toBeNull();
  });

  it("rejects a contact with no confidence recorded at all", async () => {
    state.rows = [contact({ emailConfidence: null })];
    expect(await sendableContact(TENANT, SCHOOL)).toBeNull();
  });

  it("picks the found contact when found and inferred sit side by side", async () => {
    state.rows = [
      contact({ id: "inferred", email: "guess@example.edu", emailConfidence: "inferred" }),
      contact({ id: "found", email: "real@example.edu", emailConfidence: "found" }),
    ];
    const picked = await sendableContact(TENANT, SCHOOL);
    expect(picked?.email).toBe("real@example.edu");
  });
});

describe("sendableContact — generic inboxes are never sendable", () => {
  it.each(["admissions", "info", "registrar", "president", "it"])(
    "rejects %s@",
    async (localpart) => {
      state.rows = [contact({ email: `${localpart}@example.edu` })];
      expect(await sendableContact(TENANT, SCHOOL)).toBeNull();
    },
  );

  it("matches the generic list case-insensitively", async () => {
    state.rows = [contact({ email: "Admissions@example.edu" })];
    expect(await sendableContact(TENANT, SCHOOL)).toBeNull();
  });

  it("rejects a contact with no email at all", async () => {
    state.rows = [contact({ email: null })];
    expect(await sendableContact(TENANT, SCHOOL)).toBeNull();
  });
});

describe("sendableContact — prefers a titled human", () => {
  it("returns the titled contact even when it was extracted second", async () => {
    state.rows = [
      contact({ id: "untitled", email: "someone@example.edu", title: null }),
      contact({ id: "titled", email: "coach@example.edu", title: "Esports Coach" }),
    ];
    expect((await sendableContact(TENANT, SCHOOL))?.email).toBe("coach@example.edu");
  });

  it("still returns an untitled contact when that is all there is", async () => {
    state.rows = [contact({ email: "someone@example.edu", title: null })];
    expect((await sendableContact(TENANT, SCHOOL))?.email).toBe("someone@example.edu");
  });

  it("returns null when the school has no contacts", async () => {
    expect(await sendableContact(TENANT, SCHOOL)).toBeNull();
  });
});
