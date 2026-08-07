/** Blueprint acceptance test 2: "An explicit opt-out cancels every pending
 * email immediately." suppressAndCancel is one atomic intent — suppression
 * row + cancel of every not-yet-sent email to the address + an append-only
 * audit event. Before this helper, the unsubscribe route only inserted the
 * suppression row and approved emails kept their status until the send gate
 * happened to look. */
import { describe, expect, it, vi, beforeEach } from "vitest";

const state: {
  inserted: { table: string; values: Record<string, unknown> }[];
  pendingRows: { id: string; status: string }[];
  updated: { set: Record<string, unknown> }[];
} = { inserted: [], pendingRows: [], updated: [] };

vi.mock("@/db/client", () => ({
  db: {
    insert: (table: { _?: unknown }) => ({
      values: (values: Record<string, unknown>) => {
        const entry = { table: tableName(table), values };
        state.inserted.push(entry);
        return { onConflictDoNothing: () => Promise.resolve() };
      },
    }),
    select: () => ({
      from: () => ({
        innerJoin: () => ({
          where: () => Promise.resolve(state.pendingRows),
        }),
      }),
    }),
    update: () => ({
      set: (set: Record<string, unknown>) => {
        state.updated.push({ set });
        return { where: () => Promise.resolve() };
      },
    }),
  },
  sql: {},
}));

import { suppressions, auditEvents } from "@/db/schema";
import { suppressAndCancel } from "@/email/suppress";

function tableName(table: unknown): string {
  if (table === suppressions) return "suppressions";
  if (table === auditEvents) return "audit_events";
  return "other";
}

beforeEach(() => {
  state.inserted = [];
  state.pendingRows = [];
  state.updated = [];
});

describe("suppressAndCancel", () => {
  it("suppresses, cancels every pending/approved email, and audits — in one call", async () => {
    state.pendingRows = [
      { id: "e1", status: "pending_approval" },
      { id: "e2", status: "approved" },
      { id: "e3", status: "draft" },
    ];

    const cancelled = await suppressAndCancel({
      tenantId: "t1",
      email: "Owner@Example.com",
      reason: "unsubscribe",
      source: "unsubscribe_link",
    });

    expect(cancelled).toBe(3);
    // Suppression row, lowercased address, with provenance.
    const sup = state.inserted.find((i) => i.table === "suppressions");
    expect(sup?.values).toMatchObject({
      tenantId: "t1",
      email: "owner@example.com",
      reason: "unsubscribe",
      source: "unsubscribe_link",
    });
    // Every not-yet-sent email flipped to cancelled.
    expect(state.updated).toHaveLength(1);
    expect(state.updated[0].set).toMatchObject({ status: "cancelled" });
    // Append-only audit trail records the cancellation set.
    const audit = state.inserted.find((i) => i.table === "audit_events");
    expect(audit?.values).toMatchObject({
      tenantId: "t1",
      eventType: "consent.suppressed",
      entityId: "owner@example.com",
    });
    expect(
      (audit?.values.payload as { cancelledEmailIds: string[] }).cancelledEmailIds,
    ).toEqual(["e1", "e2", "e3"]);
  });

  it("is idempotent when nothing is pending — no update, still audited", async () => {
    state.pendingRows = [];
    const cancelled = await suppressAndCancel({
      tenantId: "t1",
      email: "x@y.com",
      reason: "bounce",
      source: "hard_bounce",
    });
    expect(cancelled).toBe(0);
    expect(state.updated).toHaveLength(0);
    expect(state.inserted.find((i) => i.table === "audit_events")).toBeTruthy();
  });
});
