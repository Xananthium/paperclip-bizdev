import { redirect } from "next/navigation";
import { and, eq, isNull } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import {   signalVisible, deals, emails, leads, schools, signalDefs, signals } from "@/db/schema";
import { tierForScore } from "@/scoring/spec";

export const dynamic = "force-dynamic";

/** "What predicts wins" — the calibration report that closes the loop.
 *
 * Everything here was already being recorded (signals, sends, opens,
 * replies + sentiment, deals with outcomes, discovery source) and never
 * joined. Three questions, answered from the tenant's own history:
 *   1. Which evidence types actually lead to replies and deals?
 *      → what tenant_weights should reward (Settings can then tune them —
 *        the engine reads overrides since Phase A).
 *   2. Which discovery sources produce accounts that convert?
 *      → where the intake budget should go.
 *   3. Do higher tiers really out-perform lower ones?
 *      → whether the score deserves the trust the product puts in it.
 *
 * Honesty rule: counts are always shown next to rates. With pilot-sized
 * samples a percentage alone would be a lie of precision. */

interface OutcomeAgg {
  accounts: number;
  contacted: number;
  opened: number;
  replied: number;
  positive: number;
  dealsOpen: number;
  dealsWon: number;
}

function emptyAgg(): OutcomeAgg {
  return { accounts: 0, contacted: 0, opened: 0, replied: 0, positive: 0, dealsOpen: 0, dealsWon: 0 };
}

function pct(part: number, whole: number): string {
  if (whole === 0) return "—";
  return `${Math.round((part / whole) * 100)}%`;
}

export default async function InsightsPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const tenantId = auth.tenant.id;

  const [leadRows, signalRows, emailRows, dealRows] = await Promise.all([
    db
      .select({
        leadId: leads.id,
        schoolId: leads.schoolId,
        score: leads.score,
        source: schools.source,
      })
      .from(leads)
      .innerJoin(schools, eq(leads.schoolId, schools.id))
      .where(eq(leads.tenantId, tenantId)),
    db
      .select({ schoolId: signals.schoolId, label: signalDefs.label })
      .from(signals)
      .innerJoin(signalDefs, eq(signals.signalDefId, signalDefs.id))
      .innerJoin(schools, eq(signals.schoolId, schools.id))
      .where(and(eq(schools.tenantId, tenantId), signalVisible())),
    db
      .select({
        leadId: emails.leadId,
        sentAt: emails.sentAt,
        openedAt: emails.openedAt,
        repliedAt: emails.repliedAt,
        replySentiment: emails.replySentiment,
      })
      .from(emails)
      .where(eq(emails.tenantId, tenantId)),
    db
      .select({ schoolId: deals.schoolId, stage: deals.stage })
      .from(deals)
      .where(eq(deals.tenantId, tenantId)),
  ]);

  // Per-school outcome facts, computed once and reused by every grouping.
  const outcomeBySchool = new Map<
    string,
    { contacted: boolean; opened: boolean; replied: boolean; positive: boolean; dealOpen: boolean; dealWon: boolean }
  >();
  const leadToSchool = new Map(leadRows.map((l) => [l.leadId, l.schoolId]));
  const ensure = (schoolId: string) => {
    let o = outcomeBySchool.get(schoolId);
    if (!o) {
      o = { contacted: false, opened: false, replied: false, positive: false, dealOpen: false, dealWon: false };
      outcomeBySchool.set(schoolId, o);
    }
    return o;
  };
  for (const e of emailRows) {
    const schoolId = e.leadId ? leadToSchool.get(e.leadId) : undefined;
    if (!schoolId) continue;
    const o = ensure(schoolId);
    if (e.sentAt) o.contacted = true;
    if (e.openedAt) o.opened = true;
    if (e.repliedAt) o.replied = true;
    if (e.replySentiment === "positive") o.positive = true;
  }
  for (const d of dealRows) {
    const o = ensure(d.schoolId);
    if (d.stage === "closed_won") o.dealWon = true;
    else if (d.stage !== "closed_lost") o.dealOpen = true;
  }

  const addOutcomes = (agg: OutcomeAgg, schoolId: string) => {
    agg.accounts += 1;
    const o = outcomeBySchool.get(schoolId);
    if (!o) return;
    if (o.contacted) agg.contacted += 1;
    if (o.opened) agg.opened += 1;
    if (o.replied) agg.replied += 1;
    if (o.positive) agg.positive += 1;
    if (o.dealOpen) agg.dealsOpen += 1;
    if (o.dealWon) agg.dealsWon += 1;
  };

  // 1. Signal type → outcomes (an account counts once per signal type).
  const schoolsBySignal = new Map<string, Set<string>>();
  for (const s of signalRows) {
    const set = schoolsBySignal.get(s.label) ?? new Set<string>();
    set.add(s.schoolId);
    schoolsBySignal.set(s.label, set);
  }
  const signalAggs = [...schoolsBySignal.entries()]
    .map(([label, schoolSet]) => {
      const agg = emptyAgg();
      for (const schoolId of schoolSet) addOutcomes(agg, schoolId);
      return { label, agg };
    })
    .sort((a, b) => b.agg.replied - a.agg.replied || b.agg.accounts - a.agg.accounts);

  // 2. Discovery source → outcomes.
  const sourceAggs = new Map<string, OutcomeAgg>();
  for (const l of leadRows) {
    const agg = sourceAggs.get(l.source) ?? emptyAgg();
    addOutcomes(agg, l.schoolId);
    sourceAggs.set(l.source, agg);
  }

  // 3. Tier calibration — tier recomputed from the live cutoffs so this
  // table always reflects the CURRENT spec, not whatever was persisted.
  const tierAggs = new Map<string, OutcomeAgg>();
  for (const l of leadRows) {
    const tier = tierForScore(l.score);
    const agg = tierAggs.get(tier) ?? emptyAgg();
    addOutcomes(agg, l.schoolId);
    tierAggs.set(tier, agg);
  }
  const TIER_ORDER = ["P1", "P2", "P3", "monitor"];

  const totalContacted = [...outcomeBySchool.values()].filter((o) => o.contacted).length;

  const headerCells = (
    <tr>
      <th className="px-4 py-2 text-right">Accounts</th>
      <th className="px-4 py-2 text-right">Contacted</th>
      <th className="px-4 py-2 text-right">Opened</th>
      <th className="px-4 py-2 text-right">Replied</th>
      <th className="px-4 py-2 text-right">Positive</th>
      <th className="px-4 py-2 text-right">Open deals</th>
      <th className="px-4 py-2 text-right">Won</th>
    </tr>
  );

  const outcomeCells = (agg: OutcomeAgg) => (
    <>
      <td className="px-4 py-2 text-right">{agg.accounts}</td>
      <td className="px-4 py-2 text-right">{agg.contacted}</td>
      <td className="px-4 py-2 text-right text-muted">
        {agg.opened} <span className="text-xs">({pct(agg.opened, agg.contacted)})</span>
      </td>
      <td className="px-4 py-2 text-right font-medium">
        {agg.replied} <span className="text-xs text-muted">({pct(agg.replied, agg.contacted)})</span>
      </td>
      <td className="px-4 py-2 text-right text-teal">{agg.positive}</td>
      <td className="px-4 py-2 text-right">{agg.dealsOpen}</td>
      <td className="px-4 py-2 text-right font-semibold text-teal">{agg.dealsWon}</td>
    </>
  );

  return (
    <div>
      <h1 className="mb-2 text-2xl font-semibold">Insights — what predicts wins</h1>
      <p className="mb-6 max-w-3xl text-sm text-muted">
        The system&apos;s own history, joined: which evidence, which discovery sources, and which
        score tiers actually turn into replies and deals. Counts are shown next to every rate —
        with a small sample, a percentage alone overstates what is known. Use this to tune signal
        weights (tenant overrides feed the scoring engine directly) and where discovery budget goes.
      </p>

      {totalContacted === 0 && (
        <div className="mb-6 rounded-lg border border-amber/40 bg-amber/5 p-4 text-sm text-amber">
          No outreach has been sent yet, so outcome columns are all zero — this page becomes
          meaningful as sends, replies, and deal outcomes accumulate. The account/evidence counts
          are live already.
        </div>
      )}

      <h2 className="mb-2 text-lg font-medium">By evidence type</h2>
      <p className="mb-3 text-xs text-muted">
        Signals whose accounts keep replying deserve a bigger weight; ones that never convert are
        noise the score should stop rewarding.
      </p>
      <div className="mb-8 overflow-hidden rounded-xl border border-edge bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-raised/40 text-left text-muted">
              <tr>
                <th className="px-4 py-2">Signal</th>
                {headerCells.props.children}
              </tr>
            </thead>
            <tbody>
              {signalAggs.map(({ label, agg }) => (
                <tr key={label} className="border-t border-edge/60">
                  <td className="px-4 py-2 font-medium">{label}</td>
                  {outcomeCells(agg).props.children}
                </tr>
              ))}
              {signalAggs.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center text-muted/70">
                    No evidence detected yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <h2 className="mb-2 text-lg font-medium">By discovery source</h2>
      <p className="mb-3 text-xs text-muted">
        Where the accounts that convert actually come from — feed vs import vs manual.
      </p>
      <div className="mb-8 overflow-hidden rounded-xl border border-edge bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-raised/40 text-left text-muted">
              <tr>
                <th className="px-4 py-2">Source</th>
                {headerCells.props.children}
              </tr>
            </thead>
            <tbody>
              {[...sourceAggs.entries()]
                .sort((a, b) => b[1].accounts - a[1].accounts)
                .map(([source, agg]) => (
                  <tr key={source} className="border-t border-edge/60">
                    <td className="px-4 py-2 font-medium">{source}</td>
                    {outcomeCells(agg).props.children}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>

      <h2 className="mb-2 text-lg font-medium">Tier calibration</h2>
      <p className="mb-3 text-xs text-muted">
        If P1/P2 don&apos;t out-reply P3/monitor over time, the score isn&apos;t earning its
        ranking — tiers here are computed from the current cutoffs, not stale persisted values.
      </p>
      <div className="mb-8 overflow-hidden rounded-xl border border-edge bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-raised/40 text-left text-muted">
              <tr>
                <th className="px-4 py-2">Tier</th>
                {headerCells.props.children}
              </tr>
            </thead>
            <tbody>
              {TIER_ORDER.filter((t) => tierAggs.has(t)).map((tier) => (
                <tr key={tier} className="border-t border-edge/60">
                  <td className="px-4 py-2 font-semibold">{tier.toUpperCase()}</td>
                  {outcomeCells(tierAggs.get(tier)!).props.children}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
