import Link from "next/link";
import { redirect } from "next/navigation";
import { and, desc, eq, gte, inArray, isNotNull, notInArray, sql as dsql } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { getAccountVocab } from "@/packs/vocab";
import { db } from "@/db/client";
import { leads, schools, emails, jobs, deals, protectedAccounts, raceEvents, signals, signalDefs } from "@/db/schema";
import { isExplanation } from "@/scoring/breakdown-compat";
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
  const vocab = await getAccountVocab();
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
    raceEventRows,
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
        tier: leads.scoreTier,
        breakdown: leads.scoreBreakdown,
        schoolId: schools.id,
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
    vocab.education
      ? db
          .select({ c: dsql<number>`count(*)::int` })
          .from(raceEvents)
          .where(
            and(
              eq(raceEvents.tenantId, tenantId),
              dsql`coalesce(${raceEvents.endDate}, ${raceEvents.eventDate}) >= current_date`,
            ),
          )
      : Promise.resolve([]),
  ]);

  const openPipelineCents = openDealValues.reduce((sum, row) => sum + row.dealValueCents, 0);

  // The WHY behind each top opportunity: freshest evidence per signal type
  // (dedup by label — the engine itself counts each signal type once) and
  // the last outreach touch. Two small IN-queries over ≤10 accounts beats a
  // four-way join for a panel this size.
  const prospectSchoolIds = topProspects.map((p) => p.schoolId);
  const prospectLeadIds = topProspects.map((p) => p.id);
  const [evidenceRows, lastTouchRows] = await Promise.all([
    prospectSchoolIds.length
      ? db
          .select({
            schoolId: signals.schoolId,
            label: signalDefs.label,
            newestAt: dsql<Date>`max(${signals.detectedAt})`,
          })
          .from(signals)
          .innerJoin(signalDefs, eq(signals.signalDefId, signalDefs.id))
          .where(inArray(signals.schoolId, prospectSchoolIds))
          .groupBy(signals.schoolId, signalDefs.label)
      : Promise.resolve([]),
    prospectLeadIds.length
      ? db
          .select({
            leadId: emails.leadId,
            lastSentAt: dsql<Date | null>`max(${emails.sentAt})`,
          })
          .from(emails)
          .where(and(eq(emails.tenantId, tenantId), inArray(emails.leadId, prospectLeadIds)))
          .groupBy(emails.leadId)
      : Promise.resolve([]),
  ]);
  const evidenceBySchool = new Map<string, { label: string; ageDays: number }[]>();
  for (const row of evidenceRows) {
    const ageDays = Math.floor((Date.now() - new Date(row.newestAt).getTime()) / 86_400_000);
    const list = evidenceBySchool.get(row.schoolId) ?? [];
    list.push({ label: row.label, ageDays });
    evidenceBySchool.set(row.schoolId, list);
  }
  for (const list of evidenceBySchool.values()) list.sort((a, b) => a.ageDays - b.ageDays);
  const lastTouchByLead = new Map<string, Date | null>(
    lastTouchRows.map((r) => [r.leadId as string, r.lastSentAt ? new Date(r.lastSentAt) : null]),
  );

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
    { label: `${vocab.noun}s`, value: schoolCount?.c ?? 0, href: "/leads" },
    { label: "Qualified leads", value: qualified?.c ?? 0, href: `/leads?min_score=${draftBar}` },
    { label: "Emails sent", value: sent?.c ?? 0, href: "/leads?stage=sent" },
    { label: "Opened (approx)", value: opened?.c ?? 0, href: "/leads?stage=sent" },
    { label: "Replies", value: replied?.c ?? 0, href: "/leads?stage=replied" },
    { label: "Awaiting approval", value: pendingApproval?.c ?? 0, href: "/approvals" },
    { label: "Jobs queued", value: pendingJobs?.c ?? 0, href: "/activity" },
    { label: "Protected accounts", value: protectedAccountsCountRow?.c ?? 0, href: "/registrations" },
    { label: "Needs research", value: gapCount?.c ?? 0, href: "/gaps" },
    ...(vocab.education
      ? [{ label: "Race events (upcoming)", value: raceEventRows[0]?.c ?? 0, href: "/events" }]
      : []),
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
          signalCount: dsql<number>`count(DISTINCT ${signals.signalDefId})::int`,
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
        <ActivityFeed compact accountNoun={vocab.nounLower} />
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

      {/* The panel that answers "who are my top opportunities and WHY" —
          tier routing, the freshest evidence behind the score, the component
          mix, and whether we've actually touched them. */}
      <h2 className="mb-3 text-lg font-medium">Top opportunities</h2>
      <div className="overflow-hidden rounded-xl border border-edge bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-raised/40 text-left text-muted">
              <tr>
                <th className="px-4 py-2">{vocab.noun}</th>
                <th className="px-4 py-2">Tier</th>
                <th className="px-4 py-2 text-right">Score</th>
                <th className="px-4 py-2">Why (freshest evidence)</th>
                <th className="px-4 py-2">Components</th>
                <th className="px-4 py-2">Last touch</th>
              </tr>
            </thead>
            <tbody>
              {topProspects.map((p) => {
                const evidence = (evidenceBySchool.get(p.schoolId) ?? []).slice(0, 3);
                const breakdown = isExplanation(p.breakdown) ? p.breakdown : null;
                const lastTouch = lastTouchByLead.get(p.id) ?? null;
                const touchDays = lastTouch
                  ? Math.floor((Date.now() - lastTouch.getTime()) / 86_400_000)
                  : null;
                return (
                  <tr key={p.id} className="border-t border-edge/60 align-top">
                    <td className="px-4 py-2">
                      <Link href={`/leads/${p.id}`} className="text-primary-hi hover:underline">
                        {p.schoolName}
                      </Link>
                      <span className="ml-2 text-xs text-muted">{p.state ?? ""}</span>
                    </td>
                    <td className="px-4 py-2">
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          p.tier === "P1"
                            ? "bg-teal/20 text-teal"
                            : p.tier === "P2"
                              ? "bg-primary-hi/20 text-primary-hi"
                              : p.tier === "P3"
                                ? "bg-amber/20 text-amber"
                                : "bg-raised text-muted"
                        }`}
                      >
                        {(p.tier ?? "—").toUpperCase()}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-right font-medium">{p.score}</td>
                    <td className="px-4 py-2">
                      {evidence.length ? (
                        <div className="flex flex-wrap gap-1">
                          {evidence.map((e) => (
                            <span
                              key={e.label}
                              className={`rounded-full px-2 py-0.5 text-[11px] ${
                                e.ageDays <= 7
                                  ? "bg-teal/15 text-teal"
                                  : e.ageDays <= 30
                                    ? "bg-primary-hi/15 text-primary-hi"
                                    : "bg-raised text-muted"
                              }`}
                            >
                              {e.label} · {e.ageDays === 0 ? "today" : `${e.ageDays}d`}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-muted/70">no evidence on file</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-xs text-muted">
                      {breakdown ? (
                        <>
                          fit {Math.round(breakdown.component_breakdown.fit.total)} · dem{" "}
                          {Math.round(breakdown.component_breakdown.demand.total)} · eng{" "}
                          {Math.round(breakdown.component_breakdown.engagement.total)}
                          {breakdown.component_breakdown.risk.total > 0
                            ? ` − risk ${Math.round(breakdown.component_breakdown.risk.total)}`
                            : ""}
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-4 py-2 text-xs">
                      {touchDays === null ? (
                        <span className="text-amber">never contacted</span>
                      ) : (
                        <span className="text-muted">{touchDays === 0 ? "today" : `${touchDays}d ago`}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {topProspects.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-muted/70">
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
