import Link from "next/link";
import { redirect } from "next/navigation";
import { and, desc, eq, sql } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { emails, emailEvents, leads, schools, contacts } from "@/db/schema";
import { isSendingEnabled } from "@/env";
import { OutreachNav } from "./_components/OutreachNav";

export const dynamic = "force-dynamic";

const STATUS_STYLE: Record<string, string> = {
  pending_approval: "bg-amber/15 text-amber",
  approved: "bg-primary/20 text-primary-hi",
  sent: "bg-teal/20 text-teal",
  failed: "bg-danger/15 text-danger",
  cancelled: "bg-raised text-muted",
  draft: "bg-raised text-muted",
};

const FILTERS = [
  { value: "all", label: "All" },
  { value: "pending_approval", label: "Awaiting approval" },
  { value: "sent", label: "Sent" },
  { value: "opened", label: "Opened" },
  { value: "replied", label: "Replies" },
  { value: "failed", label: "Failed" },
];

function when(date: Date | null): string {
  if (!date) return "—";
  return new Date(date).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default async function OutreachPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const params = await searchParams;
  const filter = params.status ?? "all";

  const conditions = [eq(emails.tenantId, auth.tenant.id)];
  if (filter === "replied") conditions.push(sql`${emails.repliedAt} IS NOT NULL`);
  else if (filter === "opened") conditions.push(sql`${emails.openedAt} IS NOT NULL`);
  else if (filter !== "all") conditions.push(eq(emails.status, filter as "sent"));

  const rows = await db
    .select({
      id: emails.id,
      subject: emails.subject,
      status: emails.status,
      sentAt: emails.sentAt,
      openedAt: emails.openedAt,
      repliedAt: emails.repliedAt,
      createdAt: emails.createdAt,
      lastError: emails.lastError,
      leadId: emails.leadId,
      schoolName: schools.name,
      contactName: contacts.name,
      contactEmail: contacts.email,
      /** The reply itself: sender + snippet, recorded by the IMAP poller. */
      reply: sql<{ from?: string; snippet?: string } | null>`(
        SELECT ${emailEvents.meta} FROM ${emailEvents}
        WHERE ${emailEvents.emailId} = ${emails.id} AND ${emailEvents.type} = 'reply'
        ORDER BY ${emailEvents.occurredAt} DESC LIMIT 1
      )`,
    })
    .from(emails)
    .leftJoin(leads, eq(emails.leadId, leads.id))
    .leftJoin(schools, eq(leads.schoolId, schools.id))
    .leftJoin(contacts, eq(emails.contactId, contacts.id))
    .where(and(...conditions))
    .orderBy(desc(sql`coalesce(${emails.repliedAt}, ${emails.sentAt}, ${emails.createdAt})`))
    .limit(300);

  const [counts] = await db
    .select({
      all: sql<number>`count(*)::int`,
      pending: sql<number>`count(*) FILTER (WHERE ${emails.status} = 'pending_approval')::int`,
      sent: sql<number>`count(*) FILTER (WHERE ${emails.status} = 'sent')::int`,
      opened: sql<number>`count(*) FILTER (WHERE ${emails.openedAt} IS NOT NULL)::int`,
      replied: sql<number>`count(*) FILTER (WHERE ${emails.repliedAt} IS NOT NULL)::int`,
      failed: sql<number>`count(*) FILTER (WHERE ${emails.status} = 'failed')::int`,
    })
    .from(emails)
    .where(eq(emails.tenantId, auth.tenant.id));

  const countFor = (v: string) =>
    v === "all"
      ? counts.all
      : v === "pending_approval"
        ? counts.pending
        : v === "sent"
          ? counts.sent
          : v === "opened"
            ? counts.opened
            : v === "replied"
              ? counts.replied
              : counts.failed;

  return (
    <div>
      <OutreachNav active="/outreach" />
      <div className="mb-1 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Messages</h1>
        <Link
          href="/outreach/compose"
          className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-hi"
        >
          New email
        </Link>
      </div>
      <p className="mb-6 max-w-3xl text-sm text-muted">
        Everything written, sent and received. Drafts wait in Approvals until you sign them off;
        replies land here automatically once a mailbox with IMAP is connected.
      </p>

      {!isSendingEnabled() && (
        <div className="mb-6 rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm">
          <span className="font-medium text-danger">Sending is switched off.</span>{" "}
          <span className="text-ink/85">
            Drafts accumulate safely and nothing can leave this environment. Approving is still safe
            — it queues the send rather than performing it.
          </span>
        </div>
      )}

      <div className="mb-4 flex flex-wrap gap-2 text-sm">
        {FILTERS.map((f) => (
          <Link
            key={f.value}
            href={f.value === "all" ? "/outreach" : `/outreach?status=${f.value}`}
            className={`rounded-md border px-3 py-1.5 ${
              filter === f.value
                ? "border-primary/60 bg-primary/15 text-primary-hi"
                : "border-edge text-muted hover:bg-raised"
            }`}
          >
            {f.label} ({countFor(f.value)})
          </Link>
        ))}
      </div>

      <div className="overflow-hidden rounded-xl border border-edge bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[840px] text-sm">
            <thead className="bg-raised/40 text-left text-muted">
              <tr>
                <th className="px-4 py-2">To</th>
                <th className="px-4 py-2">Subject</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">When</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-edge/60 align-top first:border-t-0">
                  <td className="px-4 py-3">
                    <div className="text-ink/90">{row.contactName ?? row.contactEmail ?? "—"}</div>
                    <div className="text-xs text-muted">
                      {row.leadId ? (
                        <Link href={`/leads/${row.leadId}`} className="hover:underline">
                          {row.schoolName}
                        </Link>
                      ) : (
                        row.schoolName
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="text-ink/85">{row.subject}</div>
                    {row.reply?.snippet && (
                      <div className="mt-1 max-w-xl rounded-md border-l-2 border-teal/60 bg-teal/5 px-3 py-2 text-xs text-ink/80">
                        <span className="text-teal">{row.reply.from ?? "Reply"}:</span>{" "}
                        {row.reply.snippet}
                      </div>
                    )}
                    {row.lastError && (
                      <div className="mt-1 text-xs text-danger">{row.lastError}</div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${
                        STATUS_STYLE[row.status] ?? "bg-raised text-muted"
                      }`}
                    >
                      {row.status.replace(/_/g, " ")}
                    </span>
                    {row.repliedAt && (
                      <span className="ml-1 rounded-full bg-teal/25 px-2 py-0.5 text-xs text-teal">
                        replied
                      </span>
                    )}
                    {/* The open is worth knowing even after a reply arrives —
                        "opened Tue 09:12, replied Tue 09:40" tells you how
                        hot the thread ran. Time answers WHEN, not just IF. */}
                    {row.openedAt && (
                      <span
                        className="ml-1 text-xs text-muted/70"
                        title="First open (approximate — mail apps prefetch images)"
                      >
                        opened {when(row.openedAt)}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs text-muted">
                    {when(row.repliedAt ?? row.sentAt ?? row.createdAt)}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-muted/70">
                    {filter === "all"
                      ? "No messages yet. Drafts appear here as the pipeline writes them."
                      : "Nothing in this view."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
