import Link from "next/link";
import { redirect } from "next/navigation";
import { and, desc, eq, gte, isNotNull, notInArray, sql as dsql } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { leads, schools, emails, jobs, deals, protectedAccounts, raceEvents, signals } from "@/db/schema";
import { buyerIntentEnabled } from "@/entitlements";
import { buildCommissionStatement } from "@/deals/statements";
import { currentPeriod } from "@/deals/period";
import { formatCents } from "@/lib/format";
import { normalizeThreshold } from "@/scoring/threshold";
import { RunPipelineButton } from "../_components/RunPipelineButton";
import { ActivityFeed } from "../_components/ActivityFeed";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const tenantId = auth.tenant.id;
  // The tile must agree with the gate that actually stops drafts — the
  // tenant's configured bar, not a number frozen at whatever the default
  // was the day this page was written.
  const draftBar = normalizeThreshold(auth.tenant.settings.minLeadScoreToDraft);

  const [
    [schoolCount],
    [qualified],
    [sent],
    [opened],
    [replied],
    [pendingApproval],
    [pendingJobs],
    topProspects,
    openDealValues,
    { totals: commissionTotals },
    [protectedAccountsCountRow],
    [upcomingRaceEvents],
  ] = await Promise.all([
    db.select({ c: dsql<number>`count(*)::int` }).from(schools).where(eq(schools.tenantId, tenantId)),
    db.select({ c: dsql<number>`count(*)::int` }).from(leads).where(and(eq(leads.tenantId, tenantId), gte(leads.score, draftBar))),
    db.select({ c: dsql<number>`count(*)::int` }).from(emails).where(and(eq(emails.tenantId, tenantId), eq(emails.status, "sent"))),
    db.select({ c: dsql<number>`count(*)::int` }).from(emails).where(and(eq(emails.tenantId, tenantId), isNotNull(emails.openedAt))),
    db.select({ c: dsql<number>`count(*)::int` }).from(emails).where(and(eq(emails.tenantId, tenantId), isNotNull(emails.repliedAt))),
    db.select({ c: dsql<number>`count(*)::int` }).from(emails).where(and(eq(emails.tenantId, tenantId), eq(emails.status, "pending_approval"))),
    db.select({ c: dsql<number>`count(*)::int` }).from(jobs).where(and(eq(jobs.tenantId, tenantId), eq(jobs.status, "pending"))),
    db
      .select({
        id: leads.id,
        score: leads.score,
        stage: leads.stage,
        schoolName: schools.name,
        state: schools.state,
      })
      .from(leads)
      .innerJoin(schools, eq(leads.schoolId, schools.id))
      .where(eq(leads.tenantId, tenantId))
      .orderBy(desc(leads.score))
      .limit(10),
    // Open pipeline value: sum in JS over fetched rows, matching this
    // codebase's preference for money math (avoids raw-SQL bigint-string
    // surprises).
    db
      .select({ dealValueCents: deals.dealValueCents })
      .from(deals)
      .where(and(eq(deals.tenantId, tenantId), notInArray(deals.stage, ["closed_won", "closed_lost"]))),
    buildCommissionStatement(tenantId, currentPeriod(), auth.tenant.settings.commissionRateBps ?? 2000),
    db
      .select({ c: dsql<number>`count(*)::int` })
      .from(protectedAccounts)
      .where(and(eq(protectedAccounts.tenantId, tenantId), eq(protectedAccounts.status, "accepted"))),
    // Upcoming = through the event's last day (endDate for multi-day).
    db
      .select({ c: dsql<number>`count(*)::int` })
      .from(raceEvents)
      .where(
        and(
          eq(raceEvents.tenantId, tenantId),
          dsql`coalesce(${raceEvents.endDate}, ${raceEvents.eventDate}) >= current_date`,
        ),
      ),
  ]);

  const openPipelineCents = openDealValues.reduce((sum, row) => sum + row.dealValueCents, 0);

  // Accounts with no address we can send to. Counted here so 32 invisible
  // prospects become a number on the first screen JC sees rather than
  // something you only find by going looking.
  const [gapCount] = await db
    .select({ c: dsql<number>`count(*)::int` })
    .from(schools)
    .where(
      and(
        eq(schools.tenantId, tenantId),
        dsql`${schools.disqualifiedAt} IS NULL`,
        dsql`NOT EXISTS (
          SELECT 1 FROM contacts c
          WHERE c.school_id = ${schools.id}
            AND c.email IS NOT NULL
            AND c.email_confidence = 'found'
            AND lower(split_part(c.email, '@', 1)) NOT IN (
              'info','office','admin','webmaster','contact','support','noreply','no-reply',
              'help','frontdesk','attendance','registrar','admissions','admission',
              'financialaid','finaid','hr','humanresources','library','bookstore','alumni',
              'development','advancement','marketing','communications','media','news','events',
              'tickets','security','helpdesk','it','itsupport','techsupport','careers','jobs',
              'president','provost'
            )
        )`,
      ),
    );


  // Grid math (md = 4 cols): 12 single-width tiles = three clean rows, no
  // lopsided tail. Adding "Needs research" made 13 cells with the previous
  // double-width Commission hero, which put Commission alone on a fourth
  // row — so the hero now earns its emphasis from colour and placement
  // (last, where the eye lands) rather than from width.
  const tiles: { label: string; value: string | number; href: string; wide?: boolean }[] = [
    { label: "Schools", value: schoolCount?.c ?? 0, href: "/leads" },
    { label: "Qualified leads", value: qualified?.c ?? 0, href: `/leads?min_score=${draftBar}` },
    { label: "Emails sent", value: sent?.c ?? 0, href: "/leads?stage=sent" },
    { label: "Opened (approx)", value: opened?.c ?? 0, href: "/leads?stage=sent" },
    { label: "Replies", value: replied?.c ?? 0, href: "/leads?stage=replied" },
    { label: "Awaiting approval", value: pendingApproval?.c ?? 0, href: "/approvals" },
    { label: "Jobs queued", value: pendingJobs?.c ?? 0, href: "/activity" },
    { label: "Protected accounts", value: protectedAccountsCountRow?.c ?? 0, href: "/registrations" },
    { label: "Needs research", value: gapCount?.c ?? 0, href: "/gaps" },
    { label: "Race events (upcoming)", value: upcomingRaceEvents?.c ?? 0, href: "/events" },
    { label: "Open pipeline", value: formatCents(openPipelineCents), href: "/deals" },
    {
      label: "Commission earned (this month)",
      value: formatCents(commissionTotals.totalCommissionEarnedCents),
      href: "/commission",
    },
  ];

  // Paid add-on: queried only for an entitled tenant, so an unentitled one
  // pays neither the query nor the empty section.
  const showIntent = buyerIntentEnabled(auth.tenant.settings);
  const intentAccounts = showIntent
    ? await db
        .select({
          id: leads.id,
          score: leads.score,
          schoolName: schools.name,
          state: schools.state,
          signalCount: dsql<number>`count(${signals.id})::int`,
          newestAt: dsql<Date>`max(${signals.detectedAt})`,
        })
        .from(leads)
        .innerJoin(schools, eq(leads.schoolId, schools.id))
        .innerJoin(signals, eq(signals.schoolId, schools.id))
        .where(eq(leads.tenantId, tenantId))
        .groupBy(leads.id, leads.score, schools.name, schools.state)
        .orderBy(desc(dsql`max(${signals.detectedAt})`), desc(leads.score))
        .limit(5)
    : [];

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Dashboard</h1>
        <RunPipelineButton />
      </div>

      {/* 12 tiles, three clean rows of 4 — no lopsided tail row. */}
      <div className="mb-8 grid grid-cols-2 gap-4 md:grid-cols-4">
        {tiles.map((tile) => (
          <Link
            key={tile.label}
            href={tile.href}
            className={`rounded-xl border border-edge bg-surface p-4 transition-colors hover:border-primary/60 hover:bg-raised ${
              tile.wide ? "col-span-2" : ""
            }`}
          >
            <div className="text-2xl font-semibold">{tile.value}</div>
            <div className="text-sm text-muted">{tile.label}</div>
          </Link>
        ))}
      </div>

      <div className="mb-8">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-medium">Live now</h2>
          <Link href="/activity" className="text-sm text-primary-hi hover:underline">
            Full activity →
          </Link>
        </div>
        <ActivityFeed compact />
      </div>

      {showIntent && (
        <div className="mb-8">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-baseline gap-2">
              <h2 className="text-lg font-medium">Buyer intent</h2>
              <span className="rounded-full bg-magenta/15 px-2 py-0.5 text-[11px] text-magenta">
                add-on
              </span>
            </div>
            <Link href="/intent" className="text-sm text-primary-hi hover:underline">
              Full list →
            </Link>
          </div>
          <div className="overflow-hidden rounded-xl border border-edge bg-surface">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px] text-sm">
                <thead className="bg-raised/40 text-left text-muted">
                  <tr>
                    <th className="px-4 py-2">Account</th>
                    <th className="px-4 py-2">State</th>
                    <th className="px-4 py-2 text-right">Signals</th>
                    <th className="px-4 py-2 text-right">Score</th>
                  </tr>
                </thead>
                <tbody>
                  {intentAccounts.map((a) => (
                    <tr key={a.id} className="border-t border-edge/60">
                      <td className="px-4 py-2">
                        <Link href={`/leads/${a.id}`} className="text-primary-hi hover:underline">
                          {a.schoolName}
                        </Link>
                      </td>
                      <td className="px-4 py-2">{a.state ?? "—"}</td>
                      <td className="px-4 py-2 text-right">{a.signalCount}</td>
                      <td className="px-4 py-2 text-right font-medium">{a.score}</td>
                    </tr>
                  ))}
                  {intentAccounts.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center text-muted/70">
                        No demand evidence detected yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <h2 className="mb-3 text-lg font-medium">Top prospects</h2>
      <div className="overflow-hidden rounded-xl border border-edge bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm">
            <thead className="bg-raised/40 text-left text-muted">
              <tr>
                <th className="px-4 py-2">School</th>
                <th className="px-4 py-2">State</th>
                <th className="px-4 py-2">Score</th>
                <th className="px-4 py-2">Stage</th>
              </tr>
            </thead>
            <tbody>
              {topProspects.map((p) => (
                <tr key={p.id} className="border-t border-edge/60">
                  <td className="px-4 py-2">
                    <Link href={`/leads/${p.id}`} className="text-primary-hi hover:underline">
                      {p.schoolName}
                    </Link>
                  </td>
                  <td className="px-4 py-2">{p.state ?? "—"}</td>
                  <td className="px-4 py-2 font-medium">{p.score}</td>
                  <td className="px-4 py-2">{p.stage}</td>
                </tr>
              ))}
              {topProspects.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-muted/70">
                    No leads yet —{" "}
                    <Link href="/activity" className="text-primary-hi hover:underline">
                      open Activity and run Discover
                    </Link>{" "}
                    to find prospects, then run the pipeline.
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
