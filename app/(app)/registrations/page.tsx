import { redirect } from "next/navigation";
import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { getAccountVocab } from "@/packs/vocab";
import { db } from "@/db/client";
import { protectedAccounts, schools, users, leads } from "@/db/schema";
import { RegistrationActions } from "../_components/RegistrationActions";

export const dynamic = "force-dynamic";

/** School name, linked to its lead detail page when one exists
 * (`leads_tenant_school_ux` guarantees at most one lead per school), or
 * plain text otherwise — a school can be registered for protection before
 * discovery has produced a lead row for it. */
function SchoolLink({ schoolName, leadId }: { schoolName: string; leadId: string | null }) {
  if (!leadId) return <span className="font-medium">{schoolName}</span>;
  return (
    <Link href={`/leads/${leadId}`} className="font-medium text-primary-hi hover:underline">
      {schoolName}
    </Link>
  );
}

/** Days/hours remaining until `dueAt`, or "X overdue" past it. Server-side
 * so the review-due signal is honest at render time rather than drifting on
 * a client that never re-ticks. */
function formatDueCountdown(dueAt: Date, now: Date): { text: string; overdue: boolean } {
  const diffMs = dueAt.getTime() - now.getTime();
  const overdue = diffMs <= 0;
  const absMs = Math.abs(diffMs);
  const hours = Math.floor(absMs / (1000 * 60 * 60));
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;

  const magnitude =
    days > 0
      ? `${days}d ${remHours}h`
      : `${hours}h`;

  return {
    text: overdue ? `${magnitude} overdue` : `due in ${magnitude}`,
    overdue,
  };
}

export default async function RegistrationsPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const vocab = await getAccountVocab();

  const rows = await db
    .select({
      id: protectedAccounts.id,
      schoolId: protectedAccounts.schoolId,
      schoolName: schools.name,
      leadId: leads.id,
      protectedByName: users.name,
      protectedByEmail: users.email,
      status: protectedAccounts.status,
      reviewDueAt: protectedAccounts.reviewDueAt,
      protectionExpiresAt: protectedAccounts.protectionExpiresAt,
      rejectReason: protectedAccounts.rejectReason,
      decidedAt: protectedAccounts.decidedAt,
    })
    .from(protectedAccounts)
    .innerJoin(schools, eq(protectedAccounts.schoolId, schools.id))
    .innerJoin(users, eq(protectedAccounts.protectedByUserId, users.id))
    .leftJoin(
      leads,
      and(eq(leads.schoolId, protectedAccounts.schoolId), eq(leads.tenantId, protectedAccounts.tenantId)),
    )
    .where(eq(protectedAccounts.tenantId, auth.tenant.id))
    .orderBy(desc(protectedAccounts.reviewDueAt));

  const now = new Date();
  const pending = rows
    .filter((r) => r.status === "pending_review")
    .sort((a, b) => a.reviewDueAt.getTime() - b.reviewDueAt.getTime());
  const accepted = rows
    .filter((r) => r.status === "accepted")
    .sort((a, b) => a.protectionExpiresAt.getTime() - b.protectionExpiresAt.getTime());
  const closedOut = rows
    .filter((r) => r.status === "rejected" || r.status === "expired")
    .sort((a, b) => (b.decidedAt?.getTime() ?? 0) - (a.decidedAt?.getTime() ?? 0));

  return (
    <div className="max-w-3xl">
      <h1 className="mb-2 text-2xl font-semibold">Accounts</h1>
      <p className="mb-6 text-sm text-muted">
        Registered {vocab.nounLower} protections, pending manager review, and their outcomes.
      </p>

      <h2 className="mb-2 text-lg font-medium">Pending review</h2>
      <div className="mb-8 space-y-3">
        {pending.map((row) => {
          const countdown = formatDueCountdown(row.reviewDueAt, now);
          return (
            <div key={row.id} className="rounded-xl border border-edge bg-surface p-5">
              <div className="mb-1 flex items-center justify-between">
                <SchoolLink schoolName={row.schoolName} leadId={row.leadId} />
                <span
                  className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${
                    countdown.overdue ? "bg-danger/20 text-danger" : "bg-amber/20 text-amber"
                  }`}
                >
                  {countdown.text}
                </span>
              </div>
              <p className="mb-3 text-sm text-muted">
                Registered by {row.protectedByName ?? row.protectedByEmail} · review due{" "}
                {row.reviewDueAt.toLocaleDateString()}
              </p>
              {auth.role === "owner" ? (
                <RegistrationActions registrationId={row.id} />
              ) : (
                <span className="text-xs text-muted">Awaiting owner decision.</span>
              )}
            </div>
          );
        })}
        {pending.length === 0 && (
          <p className="rounded-xl border border-dashed border-edge p-8 text-center text-muted/70">
            No registrations pending review.
          </p>
        )}
      </div>

      <h2 className="mb-2 text-lg font-medium">Protected (accepted)</h2>
      <div className="mb-8 space-y-3">
        {accepted.map((row) => (
          <div key={row.id} className="rounded-xl border border-edge bg-surface p-5">
            <div className="mb-1 flex items-center justify-between">
              <SchoolLink schoolName={row.schoolName} leadId={row.leadId} />
              <span className="inline-flex items-center rounded-full bg-teal/20 px-3 py-1 text-xs font-semibold text-teal">
                Protected
              </span>
            </div>
            <p className="text-sm text-muted">
              Registered by {row.protectedByName ?? row.protectedByEmail} · protection expires{" "}
              {row.protectionExpiresAt.toLocaleDateString()}
            </p>
          </div>
        ))}
        {accepted.length === 0 && (
          <p className="rounded-xl border border-dashed border-edge p-8 text-center text-muted/70">
            No accepted protections yet.
          </p>
        )}
      </div>

      <h2 className="mb-2 text-lg font-medium">Rejected / expired</h2>
      <div className="space-y-3">
        {closedOut.map((row) => (
          <div key={row.id} className="rounded-xl border border-edge bg-surface p-5 opacity-60">
            <div className="mb-1 flex items-center justify-between">
              <span className="font-medium">{row.schoolName}</span>
              <span className="inline-flex items-center rounded-full bg-raised px-3 py-1 text-xs font-semibold text-muted">
                {row.status === "rejected" ? "Rejected" : "Expired"}
              </span>
            </div>
            <p className="text-sm text-muted">
              Registered by {row.protectedByName ?? row.protectedByEmail}
              {row.status === "rejected" && row.rejectReason ? ` · reason: ${row.rejectReason}` : ""}
            </p>
          </div>
        ))}
        {closedOut.length === 0 && (
          <p className="rounded-xl border border-dashed border-edge p-8 text-center text-muted/70">
            No rejected or expired registrations.
          </p>
        )}
      </div>
    </div>
  );
}
