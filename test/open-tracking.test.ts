/** The open-tracking pixel route: it must ALWAYS hand back the GIF (a
 * broken image in a prospect's email client is worse than a lost data
 * point), set openedAt exactly once, emit the activity only on first open,
 * and throttle event rows so Gmail's proxy re-fetches can't grow
 * email_events without bound. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  selectResults: [] as unknown[][],
  ops: [] as string[],
  inserted: [] as unknown[],
  updated: [] as unknown[],
  throwOnSelect: false,
}));

vi.mock("@/db/client", () => {
  function chain(kind: "select" | "update" | "insert") {
    state.ops.push(kind);
    if (kind === "select" && state.throwOnSelect) throw new Error("db down");
    const result = kind === "select" ? (state.selectResults.shift() ?? []) : undefined;
    const c: Record<string, unknown> = {};
    for (const m of ["from", "where", "orderBy", "limit"]) c[m] = () => c;
    c.set = (v: unknown) => {
      state.updated.push(v);
      return c;
    };
    c.values = (v: unknown) => {
      state.inserted.push(v);
      return c;
    };
    c.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
      Promise.resolve(result).then(res, rej);
    return c;
  }
  return {
    db: {
      select: () => chain("select"),
      update: () => chain("update"),
      insert: () => chain("insert"),
    },
  };
});

vi.mock("@/activity/emit", () => ({ emitActivity: vi.fn(async () => {}) }));

import { GET, OPEN_DEDUP_WINDOW_MS } from "../app/api/t/open/[token]/route";
import { emitActivity } from "@/activity/emit";

const emitMock = vi.mocked(emitActivity);

function hit(token = "tok1") {
  return GET(new Request(`http://localhost/api/t/open/${token}`), {
    params: Promise.resolve({ token }),
  });
}

const SENT_EMAIL = {
  id: "e1",
  tenantId: "t1",
  leadId: "l1",
  subject: "sim racing in the new lab",
  status: "sent",
  openedAt: null as Date | null,
};

beforeEach(() => {
  state.selectResults = [];
  state.ops = [];
  state.inserted = [];
  state.updated = [];
  state.throwOnSelect = false;
  emitMock.mockClear();
});

async function expectPixel(res: Response) {
  expect(res.status).toBe(200);
  expect(res.headers.get("Content-Type")).toBe("image/gif");
  expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(0);
}

describe("open pixel route", () => {
  it("first open: sets openedAt, emits activity, records one event", async () => {
    state.selectResults = [[SENT_EMAIL], /* dedup lookup */ []];
    await expectPixel(await hit());
    expect(state.updated).toHaveLength(1);
    expect(state.updated[0]).toHaveProperty("openedAt");
    expect(emitMock).toHaveBeenCalledTimes(1);
    expect(emitMock.mock.calls[0][1]).toBe("email_opened");
    expect(state.inserted).toEqual([{ emailId: "e1", type: "open" }]);
  });

  it("repeat hit inside the window: no update, no activity, NO second event row", async () => {
    state.selectResults = [
      [{ ...SENT_EMAIL, openedAt: new Date() }],
      [{ id: "ev-recent" }], // dedup lookup finds a fresh open event
    ];
    await expectPixel(await hit());
    expect(state.updated).toHaveLength(0);
    expect(emitMock).not.toHaveBeenCalled();
    expect(state.inserted).toHaveLength(0);
  });

  it("come-back-later open: records a new event but never re-emits the activity", async () => {
    state.selectResults = [
      [{ ...SENT_EMAIL, openedAt: new Date(Date.now() - 3 * OPEN_DEDUP_WINDOW_MS) }],
      [], // no event inside the window
    ];
    await expectPixel(await hit());
    expect(state.updated).toHaveLength(0);
    expect(emitMock).not.toHaveBeenCalled();
    expect(state.inserted).toEqual([{ emailId: "e1", type: "open" }]);
  });

  it("unknown token or unsent email: pixel only, nothing recorded", async () => {
    state.selectResults = [[]];
    await expectPixel(await hit("nope"));

    state.selectResults = [[{ ...SENT_EMAIL, status: "pending_approval" }]];
    await expectPixel(await hit());

    expect(state.updated).toHaveLength(0);
    expect(state.inserted).toHaveLength(0);
    expect(emitMock).not.toHaveBeenCalled();
  });

  it("returns the pixel even when the database is down", async () => {
    state.throwOnSelect = true;
    await expectPixel(await hit());
  });

  it("dedup window is 15 minutes", () => {
    expect(OPEN_DEDUP_WINDOW_MS).toBe(15 * 60 * 1000);
  });
});
