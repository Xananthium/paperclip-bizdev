import { redirect } from "next/navigation";
import { and, asc, eq, notInArray } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { deals, schools } from "@/db/schema";
import { RecordPaymentForm } from "../_components/RecordPaymentForm";
import { buildCommissionStatement } from "@/deals/statements";
import { buildPipelineReport } from "@/deals/pipeline-report";
import { currentPeriod } from "@/deals/period";
import { formatCents } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function CommissionPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; repId?: string }>;
}) {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const params = await searchParams;
  const period = params.period ?? currentPeriod();

  const fallbackRateBps = auth.tenant.settings.commissionRateBps ?? 2000;

  // Deals a payment could land against. Lost deals are excluded — recording
  // money against one is almost always a mis-click, and the deal page is
  // still there for the genuine exception.
  const payableDeals = await db
    .select({ id: deals.id, name: deals.name, schoolName: schools.name })
    .from(deals)
    .innerJoin(schools, eq(deals.schoolId, schools.id))
    .where(and(eq(deals.tenantId, auth.tenant.id), notInArray(deals.stage, ["closed_lost"])))
    .orderBy(asc(schools.name));

  const [{ rows, totals }, pipeline] = await Promise.all([
    buildCommissionStatement(auth.tenant.id, period, fallbackRateBps, params.repId),
    buildPipelineReport(auth.tenant.id, auth.tenant.settings.territoryStates, "all", params.repId),
  ]);

  const hasTerritory = pipeline.territoryStates !== null;

  const statCards = [
    { label: "Total collected", value: formatCents(totals.totalCollectedCents) },
    { label: "Commission earned", value: formatCents(totals.totalCommissionEarnedCents) },
    { label: "Commission paid", value: formatCents(totals.totalCommissionPaidCents) },
    { label: "Outstanding balance", value: formatCents(totals.totalBalanceCents) },
  ];

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Commission</h1>
        <form method="GET" className="flex items-center gap-2">
          <input
            type="month"
            name="period"
            defaultValue={period}
            className="rounded-md border border-edge px-3 py-1.5 text-sm"
          />
          <button
            type="submit"
            className="rounded-md border border-edge px-3 py-1.5 text-sm text-ink/85 hover:bg-raised"
          >
            View
          </button>
        </form>
      </div>

      <RecordPaymentForm deals={payableDeals} />

      <div className="mb-8 grid grid-cols-2 gap-4 md:grid-cols-4">
        {statCards.map((card) => (
          <div key={card.label} className="rounded-xl border border-edge bg-surface p-4">
            <div className="text-2xl font-semibold">{card.value}</div>
            <div className="text-sm text-muted">{card.label}</div>
          </div>
        ))}
      </div>

      <h2 className="mb-3 text-lg font-medium">Statement for {period}</h2>
      <div className="mb-8 overflow-hidden rounded-xl border border-edge bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[800px] text-sm">
            <thead className="bg-raised/40 text-left text-muted">
              <tr>
                <th className="px-4 py-2">Customer</th>
                <th className="px-4 py-2">Deal</th>
                <th className="px-4 py-2">Deal value</th>
                <th className="px-4 py-2">Collected</th>
                <th className="px-4 py-2">Commission earned</th>
                <th className="px-4 py-2">Commission paid</th>
                <th className="px-4 py-2">Balance</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.school}-${row.dealName}`} className="border-t border-edge/60 hover:bg-raised">
                  <td className="px-4 py-2 font-medium">{row.school}</td>
                  <td className="px-4 py-2">{row.dealName}</td>
                  <td className="px-4 py-2">{formatCents(row.dealValueCents)}</td>
                  <td className="px-4 py-2">{formatCents(row.collectedCents)}</td>
                  <td className="px-4 py-2">{formatCents(row.commissionEarnedCents)}</td>
                  <td className="px-4 py-2">{formatCents(row.commissionPaidCents)}</td>
                  <td className="px-4 py-2 font-semibold">{formatCents(row.balanceCents)}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-muted/70">
                    No collections recorded for {period}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <h2 className="mb-3 text-lg font-medium">Open pipeline by stage</h2>
      <div className="overflow-hidden rounded-xl border border-edge bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-raised/40 text-left text-muted">
              <tr>
                <th className="px-4 py-2">Stage</th>
                {hasTerritory && <th className="px-4 py-2">In territory</th>}
                {hasTerritory && <th className="px-4 py-2">Out of territory</th>}
                <th className="px-4 py-2">Total</th>
              </tr>
            </thead>
            <tbody>
              {pipeline.stages.map((stageRow) => (
                <tr key={stageRow.stage} className="border-t border-edge/60">
                  <td className="px-4 py-2 font-medium">{stageRow.stage.replace(/_/g, " ")}</td>
                  {hasTerritory && (
                    <td className="px-4 py-2">{formatCents(stageRow.inTerritoryCents)}</td>
                  )}
                  {hasTerritory && (
                    <td className="px-4 py-2">{formatCents(stageRow.outOfTerritoryCents)}</td>
                  )}
                  <td className="px-4 py-2 font-semibold">{formatCents(stageRow.totalCents)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-edge/60 bg-raised/40">
                <td className="px-4 py-2 font-semibold">Total</td>
                {hasTerritory && (
                  <td className="px-4 py-2 font-semibold">
                    {formatCents(pipeline.totals.inTerritoryCents)}
                  </td>
                )}
                {hasTerritory && (
                  <td className="px-4 py-2 font-semibold">
                    {formatCents(pipeline.totals.outOfTerritoryCents)}
                  </td>
                )}
                <td className="px-4 py-2 font-semibold">{formatCents(pipeline.totals.totalCents)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}
