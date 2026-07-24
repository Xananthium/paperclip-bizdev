import Link from "next/link";
import { redirect } from "next/navigation";
import { and, desc, eq, ilike, inArray, or } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { deals, schools, users, dealCollections } from "@/db/schema";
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
      schoolName: schools.name,
      state: schools.state,
      ownerName: users.name,
    })
    .from(deals)
    .innerJoin(schools, eq(deals.schoolId, schools.id))
    .leftJoin(users, eq(deals.ownerUserId, users.id))
    .where(and(...conditions))
    .orderBy(desc(deals.updatedAt))
    .limit(500);

  // Territory filtering happens in JS, post-fetch, against the same pure
  // `isInTerritory` function tested in test/territory.test.ts — never pushed
  // into the SQL WHERE clause (avoids NOT IN null-handling foot-guns).
  const rows = allRows.filter((row) => {
    if (params.territory === "in") return isInTerritory(row.state, auth.tenant.settings.territoryStates);
    if (params.territory === "out") return !isInTerritory(row.state, auth.tenant.settings.territoryStates);
    return true;
  });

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

      <DealForm schools={schoolRows} />

      <form method="GET" className="mb-4 flex flex-wrap items-center gap-2">
        <input
          type="text"
          name="q"
          defaultValue={params.q ?? ""}
          placeholder="Search deals or schools…"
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
                <th className="px-4 py-2">School</th>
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
