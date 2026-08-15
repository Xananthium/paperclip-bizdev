import Link from "next/link";
import { redirect } from "next/navigation";
import { and, eq, ilike, inArray, or, sql as dsql } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { getAccountVocab } from "@/packs/vocab";
import { db } from "@/db/client";
import { deals, schools, users, dealCollections, dealStageHistory } from "@/db/schema";
import { dealCommissionSummary, type CollectionForCommission } from "@/deals/commission";
import { DEAL_STAGES } from "@/deals/transitions";
import { formatCents } from "@/lib/format";
import { isInTerritory } from "@/territory";
import { DealForm } from "../_components/DealForm";

export const dynamic = "force-dynamic";

const STAGE_COLORS: Record<string, string> = {
  target: "bg-raised text-ink/70",
  qualified: "bg-raised text-ink/70",
  discovery: "bg-primary/15 text-primary-hi",
  stakeholder_map: "bg-primary/15 text-primary-hi",
  program_design: "bg-magenta/15 text-magenta",
  budget_procurement: "bg-magenta/15 text-magenta",
  proposal_pilot: "bg-amber/15 text-amber",
  contract_review: "bg-amber/25 text-amber",
  closed_won: "bg-teal/35 text-teal",
  closed_lost: "bg-danger/15 text-danger",
};

export default async function DealsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; stage?: string; territory?: string }>;
}) {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const vocab = await getAccountVocab();
  const params = await searchParams;

  const conditions = [eq(deals.tenantId, auth.tenant.id)];
  if (params.q) {
    const like = `%${params.q}%`;
    const searchCondition = or(ilike(deals.name, like), ilike(schools.name, like));
    if (searchCondition) conditions.push(searchCondition);
  }
  if (params.stage) conditions.push(eq(deals.stage, params.stage as never));

  const filtered = Boolean(params.q || params.stage || params.territory);

  const allRows = await db
    .select({
      id: deals.id,
      name: deals.name,
      stage: deals.stage,
      dealValueCents: deals.dealValueCents,
      expectedCloseDate: deals.expectedCloseDate,
      createdAt: deals.createdAt,
      schoolName: schools.name,
      state: schools.state,
      ownerName: users.name,
    })
    .from(deals)
    .innerJoin(schools, eq(deals.schoolId, schools.id))
    .leftJoin(users, eq(deals.ownerUserId, users.id))
    .where(and(...conditions))
    .limit(500);

  // Territory filtering happens in JS, post-fetch, against the same pure
  // `isInTerritory` function tested in test/territory.test.ts — never pushed
  // into the SQL WHERE clause (avoids NOT IN null-handling foot-guns).
  const territoryRows = allRows.filter((row) => {
    if (params.territory === "in") return isInTerritory(row.state, auth.tenant.settings.territoryStates);
    if (params.territory === "out") return !isInTerritory(row.state, auth.tenant.settings.territoryStates);
    return true;
  });

  // Rank like a pipeline, not a changelog: open deals first — biggest value,
  // then nearest expected close — with closed deals at the bottom (newest
  // outcome first). `updatedAt` ordering buried the deals worth working.
  const CLOSED = new Set(["closed_won", "closed_lost"]);
  const rows = [...territoryRows].sort((a, b) => {
    const aClosed = CLOSED.has(a.stage) ? 1 : 0;
    const bClosed = CLOSED.has(b.stage) ? 1 : 0;
    if (aClosed !== bClosed) return aClosed - bClosed;
    if (aClosed) return b.createdAt.getTime() - a.createdAt.getTime();
    if (b.dealValueCents !== a.dealValueCents) return b.dealValueCents - a.dealValueCents;
    const aClose = a.expectedCloseDate ? new Date(a.expectedCloseDate).getTime() : Infinity;
    const bClose = b.expectedCloseDate ? new Date(b.expectedCloseDate).getTime() : Infinity;
    return aClose - bClose;
  });

  // Stage age from deal_stage_history (falls back to the deal's creation
  // date when a deal has never moved) — a deal sitting still is the signal
  // a rep needs surfaced, and the history table already records every move.
  const stageAgeIds = rows.filter((r) => !CLOSED.has(r.stage)).map((r) => r.id);
  const lastMoveRows = stageAgeIds.length
    ? await db
        .select({ dealId: dealStageHistory.dealId, lastMove: dsql<Date>`max(${dealStageHistory.createdAt})` })
        .from(dealStageHistory)
        .where(and(eq(dealStageHistory.tenantId, auth.tenant.id), inArray(dealStageHistory.dealId, stageAgeIds)))
        .groupBy(dealStageHistory.dealId)
    : [];
  const lastMoveByDeal = new Map(lastMoveRows.map((r) => [r.dealId, new Date(r.lastMove)]));
  const STALLED_AFTER_DAYS = 14;

  const dealIds = rows.map((row) => row.id);
  const collectionRows =
    dealIds.length > 0
      ? await db
          .select({
            dealId: dealCollections.dealId,
            amountCents: dealCollections.amountCents,
            commissionRateSnapshotBps: dealCollections.commissionRateSnapshotBps,
            commissionPaidCents: dealCollections.commissionPaidCents,
          })
          .from(dealCollections)
          .where(
            and(eq(dealCollections.tenantId, auth.tenant.id), inArray(dealCollections.dealId, dealIds)),
          )
      : [];

  const collectionsByDeal = new Map<string, CollectionForCommission[]>();
  for (const collection of collectionRows) {
    const list = collectionsByDeal.get(collection.dealId) ?? [];
    list.push({
      amountCents: collection.amountCents,
      commissionRateSnapshotBps: collection.commissionRateSnapshotBps,
      commissionPaidCents: collection.commissionPaidCents,
    });
    collectionsByDeal.set(collection.dealId, list);
  }
  const fallbackRateBps = auth.tenant.settings.commissionRateBps ?? 2000;

  const schoolRows = await db
    .select({ id: schools.id, name: schools.name })
    .from(schools)
    .where(eq(schools.tenantId, auth.tenant.id))
    .orderBy(schools.name)
    .limit(500);

  return (
    <div>
      <div className="mb-6 flex items-center gap-3">
        <h1 className="text-2xl font-semibold">Deals</h1>
        {filtered && (
          <Link
            href="/deals"
            className="rounded-full bg-primary/15 px-3 py-1 text-xs text-primary-hi hover:bg-primary/25"
          >
            filtered — clear ✕
          </Link>
        )}
      </div>

      <DealForm schools={schoolRows} accountNoun={vocab.noun} />

      <form method="GET" className="mb-4 flex flex-wrap items-center gap-2">
        <input
          type="text"
          name="q"
          defaultValue={params.q ?? ""}
          placeholder={`Search deals or ${vocab.nounLower}s...`}
          className="rounded-md border border-edge px-3 py-1.5 text-sm"
        />
        <select
          name="stage"
          defaultValue={params.stage ?? ""}
          className="rounded-md border border-edge px-2 py-1.5 text-sm"
        >
          <option value="">All stages</option>
          {DEAL_STAGES.map((s) => (
            <option key={s} value={s}>
              {s.replace(/_/g, " ")}
            </option>
          ))}
        </select>
        <select
          name="territory"
          defaultValue={params.territory ?? ""}
          className="rounded-md border border-edge px-2 py-1.5 text-sm"
        >
          <option value="">All territory</option>
          <option value="in">In territory</option>
          <option value="out">Out of territory</option>
        </select>
        <button
          type="submit"
          className="rounded-md border border-edge px-3 py-1.5 text-sm text-ink/85 hover:bg-raised"
        >
          Filter
        </button>
      </form>

      <div className="overflow-hidden rounded-xl border border-edge bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[800px] text-sm">
            <thead className="bg-raised/40 text-left text-muted">
              <tr>
                <th className="px-4 py-2">Name</th>
                <th className="px-4 py-2">{vocab.noun}</th>
                <th className="px-4 py-2">Stage</th>
                <th className="px-4 py-2">Value</th>
                <th className="px-4 py-2">Expected close</th>
                <th className="px-4 py-2">Owner</th>
                <th className="px-4 py-2">Commission to date</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const summary = dealCommissionSummary(
                  collectionsByDeal.get(row.id) ?? [],
                  fallbackRateBps,
                );
                return (
                  <tr key={row.id} className="border-t border-edge/60 hover:bg-raised">
                    <td className="px-4 py-2">
                      <Link href={`/deals/${row.id}`} className="font-medium text-primary-hi hover:underline">
                        {row.name}
                      </Link>
                    </td>
                    <td className="px-4 py-2">
                      {row.schoolName}
                      {!isInTerritory(row.state, auth.tenant.settings.territoryStates) && (
                        <span className="ml-2 rounded-full bg-amber/15 px-2 py-0.5 text-xs text-amber">
                          Out of territory
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2">
                      <span className={`rounded-full px-2 py-0.5 text-xs ${STAGE_COLORS[row.stage] ?? ""}`}>
                        {row.stage.replace(/_/g, " ")}
                      </span>
                      {!CLOSED.has(row.stage) &&
                        (() => {
                          const since = lastMoveByDeal.get(row.id) ?? row.createdAt;
                          const days = Math.floor((Date.now() - since.getTime()) / 86_400_000);
                          if (days < STALLED_AFTER_DAYS) return null;
                          return (
                            <span
                              className="ml-2 rounded-full bg-amber/15 px-2 py-0.5 text-[11px] text-amber"
                              title={`No stage movement since ${since.toLocaleDateString()}`}
                            >
                              stalled {days}d
                            </span>
                          );
                        })()}
                    </td>
                    <td className="px-4 py-2">{formatCents(row.dealValueCents)}</td>
                    <td className="px-4 py-2 text-muted">{row.expectedCloseDate ?? "—"}</td>
                    <td className="px-4 py-2">{row.ownerName ?? "—"}</td>
                    <td className="px-4 py-2 font-semibold">{formatCents(summary.earnedCents)}</td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-muted/70">
                    No deals yet.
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
