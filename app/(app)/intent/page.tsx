import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { and, eq, sql } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { leads, schools, signals, signalDefs, signalVisible } from "@/db/schema";
import { buyerIntentEnabled } from "@/entitlements";
import { isExplanation } from "@/scoring/breakdown-compat";
import { getPack, getPackSignalDefs, packLanes, matchLane } from "@/pipeline/steps/shared";

export const dynamic = "force-dynamic";

/** Freshness bands. Demand evidence is a claim about TIMING, so how old the
 * newest piece of evidence is matters as much as how much there is — an
 * account with one signal from this week is a better call than one with six
 * from last spring. */
function freshnessBand(days: number): { label: string; className: string } {
  if (days <= 7) return { label: "this week", className: "bg-teal/25 text-teal" };
  if (days <= 30) return { label: "this month", className: "bg-primary/20 text-primary-hi" };
  if (days <= 90) return { label: "this quarter", className: "bg-amber/15 text-amber" };
  return { label: "older", className: "bg-raised text-muted" };
}

export default async function BuyerIntentPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");

  // The section does not exist without the add-on. 404 rather than an empty
  // page, so an unentitled tenant can't browse into a paid surface.
  if (!buyerIntentEnabled(auth.tenant.settings)) notFound();

  // Distinct signal TYPES, not raw rows — the signals table stores one row
  // per (school, def, url), so a phrase in the site footer lands once per
  // crawled page (up to 30). Counting rows made 6 junk footer mentions
  // outrank one board-budget approval.
  const fetched = await db
    .select({
      leadId: leads.id,
      score: leads.score,
      stage: leads.stage,
      breakdown: leads.scoreBreakdown,
      schoolName: schools.name,
      schoolType: schools.type,
      state: schools.state,
      signalCount: sql<number>`count(DISTINCT ${signals.signalDefId})::int`,
      newestAt: sql<Date>`max(${signals.detectedAt})`,
      evidence: sql<string[]>`array_agg(DISTINCT ${signalDefs.label})`,
      signalKeys: sql<string[]>`array_agg(DISTINCT ${signalDefs.key})`,
    })
    .from(leads)
    .innerJoin(schools, eq(leads.schoolId, schools.id))
    // signalVisible: invalidated/expired evidence never counts here — the
    // lead page filters it, and this page must agree with the lead page.
    .innerJoin(signals, and(eq(signals.schoolId, schools.id), signalVisible()))
    .innerJoin(signalDefs, eq(signals.signalDefId, signalDefs.id))
    .where(eq(leads.tenantId, auth.tenant.id))
    .groupBy(leads.id, leads.score, leads.stage, leads.scoreBreakdown, schools.name, schools.type, schools.state)
    .limit(500);

  // Rank by the ENGINE's demand component — weighted by signal value,
  // decayed by age, bucket-capped, event-sponsorship included — instead of
  // raw recency/counts. Same number the score breakdown shows, so this page
  // and the lead page can never disagree about what "demand" means.
  // Which OFFER each account's evidence points at — the same lane matcher
  // drafting uses, run over the account's visible signal keys. Lane-less
  // packs (education) have no lanes and the column stays null everywhere.
  const pack = await getPack().catch(() => null);
  const lanes = pack ? packLanes(pack.config) : [];
  const defs = pack && lanes.length > 0 ? await getPackSignalDefs(pack.id) : [];
  const defWeights = new Map(defs.map((d) => [d.key, d.defaultWeight ?? 3]));

  const rows = fetched
    .map((r) => ({
      ...r,
      demandTotal: isExplanation(r.breakdown) ? r.breakdown.component_breakdown.demand.total : 0,
      lane:
        lanes.length > 0
          ? matchLane(
              lanes,
              (r.signalKeys ?? []).map((key) => ({
                key,
                label: key,
                matchedText: "",
                sourceUrl: "",
                evidencePhrase: null,
                evidencePhrases: null,
                weight: defWeights.get(key) ?? 3,
                detectedAt: new Date(r.newestAt),
              })),
            )?.label ?? null
          : null,
    }))
    .sort(
      (a, b) =>
        b.demandTotal - a.demandTotal ||
        new Date(b.newestAt).getTime() - new Date(a.newestAt).getTime(),
    );

  const [totals] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(leads)
    .where(and(eq(leads.tenantId, auth.tenant.id)));

  const now = Date.now();
  const withinWeek = rows.filter(
    (r) => (now - new Date(r.newestAt).getTime()) / 86_400_000 <= 7,
  ).length;

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-baseline gap-3">
        <h1 className="text-2xl font-semibold">Buyer intent</h1>
        <span className="rounded-full bg-magenta/15 px-2 py-0.5 text-[11px] text-magenta">
          add-on
        </span>
      </div>
      <p className="mb-6 max-w-3xl text-sm text-muted">
        Accounts showing observable demand evidence, ranked by demand strength — the scoring
        engine&apos;s weighted, freshness-decayed demand component, not a raw signal count. This is
        evidence that an account may be entering a buying window — it is not a claim that any named
        person searched for anything, and it is not a purchase probability.
      </p>

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-edge bg-surface p-4">
          <div className="text-2xl font-bold text-primary-hi xl:text-3xl">{rows.length}</div>
          <div className="text-xs text-muted">Accounts with evidence</div>
        </div>
        <div className="rounded-xl border border-edge bg-surface p-4">
          <div className="text-2xl font-bold text-teal xl:text-3xl">{withinWeek}</div>
          <div className="text-xs text-muted">Fresh this week</div>
        </div>
        <div className="rounded-xl border border-edge bg-surface p-4">
          <div className="text-2xl font-bold text-amber xl:text-3xl">
            {totals.total - rows.length}
          </div>
          <div className="text-xs text-muted">Accounts without evidence</div>
        </div>
        <div className="rounded-xl border border-edge bg-surface p-4">
          <div className="text-2xl font-bold text-magenta xl:text-3xl">
            {rows.reduce((sum, r) => sum + r.signalCount, 0)}
          </div>
          <div className="text-xs text-muted">Distinct signals</div>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap gap-2 text-sm">
        <Link
          href="/leads?intent=with"
          className="rounded-md border border-edge px-3 py-1.5 text-ink/85 hover:bg-raised"
        >
          Open in Leads →
        </Link>
        <Link
          href="/leads?intent=without"
          className="rounded-md border border-edge px-3 py-1.5 text-muted hover:bg-raised"
        >
          See accounts without evidence
        </Link>
      </div>

      <div className="overflow-hidden rounded-xl border border-edge bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-raised/40 text-left text-muted">
              <tr>
                <th className="px-4 py-2">Account</th>
                <th className="px-4 py-2">State</th>
                <th className="px-4 py-2">Offer</th>
                <th className="px-4 py-2">Evidence</th>
                <th className="px-4 py-2 text-right">Signals</th>
                <th className="px-4 py-2">Newest</th>
                <th className="px-4 py-2 text-right">Demand</th>
                <th className="px-4 py-2 text-right">Score</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const ageDays = (now - new Date(row.newestAt).getTime()) / 86_400_000;
                const band = freshnessBand(ageDays);
                return (
                  <tr key={row.leadId} className="border-t border-edge/60 first:border-t-0">
                    <td className="px-4 py-2">
                      <Link href={`/leads/${row.leadId}`} className="text-primary-hi hover:underline">
                        {row.schoolName}
                      </Link>
                    </td>
                    <td className="px-4 py-2 text-muted">{row.state ?? "—"}</td>
                    <td className="px-4 py-2 text-muted">{row.lane ?? "—"}</td>
                    <td className="px-4 py-2 text-ink/85">
                      {(row.evidence ?? []).slice(0, 3).join(" · ")}
                      {(row.evidence ?? []).length > 3 && (
                        <span className="text-muted"> +{row.evidence.length - 3}</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right">{row.signalCount}</td>
                    <td className="px-4 py-2">
                      <span className={`rounded-full px-2 py-0.5 text-xs ${band.className}`}>
                        {band.label}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-right font-medium text-magenta">
                      {row.demandTotal.toFixed(1)}
                    </td>
                    <td className="px-4 py-2 text-right font-semibold">{row.score}</td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-muted/70">
                    No demand evidence detected yet. Evidence appears here as the pipeline finishes
                    detecting signals on crawled accounts.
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
