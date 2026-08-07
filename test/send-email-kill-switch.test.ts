/** sendEmailStep's outbound-email kill switch.
 *
 * This is the single safety gate standing between a customer demo instance
 * exposed on the internet and a real cold email landing in a real person's
 * inbox. The contract is fail-closed: only the literal string "true" for
 * SENDING_ENABLED lets the step reach a provider. Unset, empty, or any
 * near-miss ("TRUE", "1", "yes") must block — and block BEFORE any of the
 * status/connection checks or provider resolution, mirroring the shape of
 * the existing no-connection branch (status: "failed", a specific
 * lastError, then return).
 *
 * The critical assertion in every blocked case: the provider is never
 * constructed and never called. A gate that blocks the DB write but still
 * dials out would be worse than no gate at all. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emails, contacts, suppressions, emailConnections, leads } from "@/db/schema";

const spies = vi.hoisted(() => ({
  update: vi.fn(),
  insert: vi.fn(),
  requireEmailProvider: vi.fn(),
  send: vi.fn(async () => ({
    providerMessageId: "pm-1",
    providerThreadId: "pt-1",
    messageIdHeader: "<msg@1>",
  })),
  enqueueJob: vi.fn(async () => {}),
  emitActivity: vi.fn(async () => {}),
  setLeadStage: vi.fn(async () => {}),
}));

/** Per-table result queues. Each `.where()` call on a table shifts the next
 * queued result off; tests seed only as many entries as the code path
 * under test is expected to actually query. An empty shift throws, which
 * would fail the test loudly rather than silently returning undefined. */
const queues = vi.hoisted(() => ({
  emails: [] as unknown[][],
  contacts: [] as unknown[][],
  suppressions: [] as unknown[][],
  emailConnections: [] as unknown[][],
  leads: [] as unknown[][],
}));

function nextFor(table: unknown, name: string): unknown[] {
  const queue =
    table === emails
      ? queues.emails
      : table === contacts
        ? queues.contacts
        : table === suppressions
          ? queues.suppressions
          : table === emailConnections
            ? queues.emailConnections
            : table === leads
              ? queues.leads
              : undefined;
  if (!queue || queue.length === 0) {
    throw new Error(`test db stub: no queued ${name} result for this select`);
  }
  return queue.shift()!;
}

vi.mock("@/db/client", () => ({
  db: {
    select: () => ({
      from: (table: unknown) => ({
        where: async () => nextFor(table, "select"),
      }),
    }),
    update: (table: unknown) => ({
      set: (values: unknown) => ({
        where: async () => {
          spies.update(table, values);
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: async (values: unknown) => {
        spies.insert(table, values);
      },
    }),
  },
}));

vi.mock("@/adapters/email/registry", () => ({
  requireEmailProvider: spies.requireEmailProvider,
}));

vi.mock("@/worker/queue", () => ({ enqueueJob: spies.enqueueJob }));
vi.mock("@/activity/emit", () => ({ emitActivity: spies.emitActivity }));

vi.mock("@/pipeline/steps/shared", () => ({
  getTenant: vi.fn(async () => ({ settings: { dailySendCap: 25 } })),
  // No config.sequence on the pack → the post-send chain is a no-op, and the
  // pre-send stop recheck finds nothing to stop on.
  getPack: vi.fn(async () => ({ id: "pack-1", key: "esports-simracing", config: {} })),
  sequenceShouldStop: vi.fn(async () => null),
  setLeadStage: spies.setLeadStage,
}));

import { sendEmailStep } from "@/pipeline/steps/send-email";
import type { Job } from "@/worker/queue";

const TENANT_ID = "t1";

const baseEmail = {
  id: "email-1",
  tenantId: TENANT_ID,
  leadId: "lead-1",
  contactId: "contact-1",
  connectionId: "conn-1",
  templateId: null,
  subject: "Hi there",
  bodyHtml: "<div>hello</div>",
  bodyText: "hello",
  status: "approved" as const,
  providerMessageId: null,
  providerThreadId: null,
  messageIdHeader: null,
  trackingToken: "tok-1",
  lastError: null,
  sentAt: null,
  openedAt: null,
  repliedAt: null,
  createdAt: new Date(),
};

const baseContact = {
  id: "contact-1",
  tenantId: TENANT_ID,
  schoolId: "school-1",
  name: "Jane Coach",
  title: "Head Coach",
  email: "jane@example.edu",
  emailConfidence: "found" as const,
};

const baseConnection = {
  id: "conn-1",
  tenantId: TENANT_ID,
  provider: "smtp" as const,
  status: "active" as const,
};

function makeJob(): Job {
  return {
    id: "job-1",
    tenantId: TENANT_ID,
    type: "send_email",
    payload: { emailId: baseEmail.id },
  } as unknown as Job;
}

/** Seeds the FULL happy-path queue (email, contact, sent-today count,
 * connection, lead row for the pre-send sequence recheck) — enough for the
 * step to sail all the way through to the provider, used only by the
 * "proceeds on exactly 'true'" case. */
function seedHappyPath(): void {
  queues.emails.push([baseEmail], [{ count: 0 }]);
  queues.contacts.push([baseContact]);
  queues.suppressions.push([]);
  queues.emailConnections.push([baseConnection]);
  queues.leads.push([{ id: "lead-1", schoolId: "school-1" }]);
}

/** Seeds just enough for the gate to fire: the initial lookup of the email
 * row by id. If the gate is broken and lets execution continue, every
 * subsequent select throws "no queued result" and fails the test loudly. */
function seedGateOnly(): void {
  queues.emails.push([baseEmail]);
}

beforeEach(() => {
  vi.clearAllMocks();
  queues.emails = [];
  queues.contacts = [];
  queues.suppressions = [];
  queues.emailConnections = [];
  queues.leads = [];
  spies.requireEmailProvider.mockReturnValue({ type: "smtp", send: spies.send });
  delete process.env.SENDING_ENABLED;
});

afterEach(() => {
  delete process.env.SENDING_ENABLED;
});

describe("sendEmailStep kill switch", () => {
  it("blocks when SENDING_ENABLED is unset", async () => {
    seedGateOnly();

    await sendEmailStep(makeJob());

    expect(spies.requireEmailProvider).not.toHaveBeenCalled();
    expect(spies.send).not.toHaveBeenCalled();
    expect(spies.update).toHaveBeenCalledWith(emails, {
      status: "failed",
      lastError: "sending disabled on this instance",
    });
  });

  it.each(["TRUE", "1", "yes", ""])(
    "blocks for the near-miss value %j",
    async (value) => {
      process.env.SENDING_ENABLED = value;
      seedGateOnly();

      await sendEmailStep(makeJob());

      expect(spies.requireEmailProvider).not.toHaveBeenCalled();
      expect(spies.send).not.toHaveBeenCalled();
      expect(spies.update).toHaveBeenCalledWith(emails, {
        status: "failed",
        lastError: "sending disabled on this instance",
      });
    },
  );

  it("blocks before the status/connection checks even run — the queued db results prove it never got past the gate", async () => {
    // Only the initial email lookup is queued. If the gate ran after the
    // status/connection checks (or not at all), the step would try a
    // second select (contact lookup) against an empty queue and throw.
    seedGateOnly();

    await expect(sendEmailStep(makeJob())).resolves.toBeUndefined();

    expect(queues.contacts).toHaveLength(0);
    expect(queues.emailConnections).toHaveLength(0);
    expect(spies.requireEmailProvider).not.toHaveBeenCalled();
  });

  it("proceeds only for exactly 'true'", async () => {
    process.env.SENDING_ENABLED = "true";
    seedHappyPath();

    await sendEmailStep(makeJob());

    expect(spies.requireEmailProvider).toHaveBeenCalledWith("smtp");
    expect(spies.send).toHaveBeenCalledTimes(1);
    expect(spies.update).toHaveBeenCalledWith(
      emails,
      expect.objectContaining({ status: "sent" }),
    );
    // Never the kill-switch failure once it actually proceeds.
    expect(spies.update).not.toHaveBeenCalledWith(
      emails,
      expect.objectContaining({ lastError: "sending disabled on this instance" }),
    );
  });
});
