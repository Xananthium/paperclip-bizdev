import { redirect, notFound } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { getAccountVocab } from "@/packs/vocab";
import { db } from "@/db/client";
import { deals, dealStageHistory, dealCollections, products, schools } from "@/db/schema";
import { dealCommissionSummary, type CollectionForCommission } from "@/deals/commission";
import { comboDiscountEarned, quoteTotals, type LineItemForQuote } from "@/deals/line-items";
import { loadLineItems } from "@/deals/quote";
import { formatCents } from "@/lib/format";
import { DealStageSelect } from "../../_components/DealStageSelect";
import { CollectionForm } from "../../_components/CollectionForm";
import { DealLineItems } from "../../_components/DealLineItems";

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

export default async function DealDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const vocab = await getAccountVocab();
  const { id } = await params;

  const [deal] = await db
    .select()
    .from(deals)
    .where(and(eq(deals.id, id), eq(deals.tenantId, auth.tenant.id)));
  if (!deal) notFound();

  const [school, stageHistory, collections, lineItems, catalog] = await Promise.all([
    db
      .select()
      .from(schools)
      .where(eq(schools.id, deal.schoolId))
      .then((rows) => rows[0] ?? null),
    db
      .select()
      .from(dealStageHistory)
      .where(and(eq(dealStageHistory.dealId, deal.id), eq(dealStageHistory.tenantId, auth.tenant.id)))
      .orderBy(desc(dealStageHistory.createdAt)),
    db
      .select()
      .from(dealCollections)
      .where(and(eq(dealCollections.dealId, deal.id), eq(dealCollections.tenantId, auth.tenant.id)))
      .orderBy(desc(dealCollections.collectedAt)),
    loadLineItems(auth.tenant.id, id),
    db
      .select()
      .from(products)
      .where(and(eq(products.tenantId, auth.tenant.id), eq(products.active, true)))
      .orderBy(asc(products.sortOrder), asc(products.name)),
  ]);

  const quote = quoteTotals(lineItems as LineItemForQuote[]);
  const comboEarned = comboDiscountEarned(lineItems as LineItemForQuote[]);

  const collectionsForCommission: CollectionForCommission[] = collections.map((collection) => ({
    amountCents: collection.amountCents,
    commissionRateSnapshotBps: collection.commissionRateSnapshotBps,
    commissionPaidCents: collection.commissionPaidCents,
  }));
  const fallbackRateBps = auth.tenant.settings.commissionRateBps ?? 2000;
  const commissionSummary = dealCommissionSummary(collectionsForCommission, fallbackRateBps);

  return (
    <div className="max-w-4xl">
      <div className="mb-6 flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold">{deal.name}</h1>
          <div className="text-sm text-muted">
            {school ? school.name : `Unknown ${vocab.nounLower}`} · {formatCents(deal.dealValueCents)}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className={`rounded-full px-2 py-0.5 text-xs ${STAGE_COLORS[deal.stage] ?? ""}`}>
            {deal.stage.replace(/_/g, " ")}
          </span>
          <DealStageSelect dealId={deal.id} stage={deal.stage} />
        </div>
      </div>

      <h2 className="mb-2 text-lg font-medium">Commission summary</h2>
      {/* 2×2 below lg — a text-3xl "$25,000.00" overflows a quarter-width
          track in narrower windows and collides with its neighbor. Same
          responsive pattern as the dashboard/commission stat grids. */}
      <div className="mb-6 grid grid-cols-2 gap-4 rounded-xl border border-edge bg-surface p-4 lg:grid-cols-4">
        <div>
          <div className="text-2xl font-bold text-primary-hi xl:text-3xl">
            {formatCents(commissionSummary.collectedCents)}
          </div>
          <div className="text-xs text-muted">Collected</div>
        </div>
        <div>
          <div className="text-2xl font-bold text-teal xl:text-3xl">
            {formatCents(commissionSummary.earnedCents)}
          </div>
          <div className="text-xs text-muted">Earned</div>
        </div>
        <div>
          <div className="text-2xl font-bold text-amber xl:text-3xl">
            {formatCents(commissionSummary.paidCents)}
          </div>
          <div className="text-xs text-muted">Paid</div>
        </div>
        <div>
          <div
            className={`text-2xl font-bold xl:text-3xl ${
              commissionSummary.balanceCents < 0 ? "text-danger" : "text-magenta"
            }`}
          >
            {formatCents(commissionSummary.balanceCents)}
          </div>
          <div className="text-xs text-muted">Balance</div>
        </div>
      </div>

      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-medium">Quote</h2>
        {quote.lineCount > 0 && (
          <div className="text-sm text-muted">
            Subtotal {formatCents(quote.subtotalCents)}
            {quote.discountCents !== 0 && (
              <span className="text-teal"> · Discount {formatCents(quote.discountCents)}</span>
            )}
            <span className="ml-2 font-semibold text-ink">
              Total {formatCents(quote.totalCents)}
            </span>
          </div>
        )}
      </div>
      <DealLineItems
        dealId={deal.id}
        items={lineItems}
        products={catalog}
        comboEarned={comboEarned}
      />

      <h2 className="mb-2 text-lg font-medium">Stage history</h2>
      <div className="mb-6 overflow-hidden rounded-xl border border-edge bg-surface">
        <div className="space-y-0.5 p-3 text-sm">
          {stageHistory.map((entry) => (
            <div
              key={entry.id}
              className="flex items-center gap-2 border-t border-edge/60 py-2 first:border-t-0"
            >
              <span className="flex-1 text-ink/85">
                {(entry.fromStage ?? "(created)").replace(/_/g, " ")} → {entry.toStage.replace(/_/g, " ")}
              </span>
              <span className="text-xs text-muted/70">{entry.createdAt.toLocaleString()}</span>
            </div>
          ))}
          {stageHistory.length === 0 && (
            <p className="py-4 text-center text-muted/70">No stage history yet.</p>
          )}
        </div>
      </div>

      <h2 className="mb-2 text-lg font-medium">Collections</h2>
      <div className="mb-6 overflow-hidden rounded-xl border border-edge bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="bg-raised/40 text-left text-muted">
              <tr>
                <th className="px-4 py-2">Collected</th>
                <th className="px-4 py-2">Amount</th>
                <th className="px-4 py-2">Method</th>
                <th className="px-4 py-2">Reference</th>
              </tr>
            </thead>
            <tbody>
              {collections.map((collection) => (
                <tr key={collection.id} className="border-t border-edge/60 first:border-t-0">
                  <td className="px-4 py-2">{collection.collectedAt}</td>
                  <td className="px-4 py-2 font-semibold">{formatCents(collection.amountCents)}</td>
                  <td className="px-4 py-2">{collection.method ?? "—"}</td>
                  <td className="px-4 py-2">{collection.reference ?? "—"}</td>
                </tr>
              ))}
              {collections.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-muted/70">
                    No collections recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <CollectionForm dealId={deal.id} />
    </div>
  );
}
