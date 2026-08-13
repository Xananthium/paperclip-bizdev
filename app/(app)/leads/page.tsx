import Link from "next/link";
import { redirect } from "next/navigation";
import { and, desc, eq, exists, gte, ilike, not } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { accountTypeLabel, getAccountVocab } from "@/packs/vocab";
import { db } from "@/db/client";
import { leads, schools, signals } from "@/db/schema";
import { isInTerritory } from "@/territory";
import { buyerIntentEnabled, effectiveIntentFilter } from "@/entitlements";

export const dynamic = "force-dynamic";

const STAGE_COLORS: Record<string, string> = {
  new: "bg-raised text-ink/70",
  crawled: "bg-primary/15 text-primary-hi",
  qualified: "bg-amber/15 text-amber",
  contacts_found: "bg-amber/15 text-amber",
  drafted: "bg-magenta/15 text-magenta",
  approved: "bg-primary/25 text-primary-hi",
  sent: "bg-teal/15 text-teal",
  replied: "bg-teal/25 text-teal",
  won: "bg-teal/35 text-teal",
  lost: "bg-danger/15 text-danger",
};

export default async function LeadsPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    state?: string;
    stage?: string;
    min_score?: string;
    territory?: string;
    intent?: string;
    tier?: string;
  }>;
}) {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const vocab = await getAccountVocab();
  const params = await searchParams;
  const branchTitle = vocab.education
    ? "Branch campus — the main campus is a separate account"
    : "Branch location — the primary account is separate";

  const hasBuyerIntent = buyerIntentEnabled(auth.tenant.settings);
  // Collapses to "all" for a tenant without the buyer-intent entitlement —
  // a hand-typed ?intent=with must not return an empty list to someone who
  // has no intent data to divide on.
  const intentFilter = effectiveIntentFilter(params.intent, auth.tenant.settings);

  const conditions = [eq(leads.tenantId, auth.tenant.id)];
  if (params.q) conditions.push(ilike(schools.name, `%${params.q}%`));
  if (params.state) conditions.push(ilike(schools.state, params.state));
  if (params.stage) conditions.push(eq(leads.stage, params.stage as never));
  const minScore = Number(params.min_score);
  if (Number.isFinite(minScore) && params.min_score) conditions.push(gte(leads.score, minScore));
  if (params.tier && ["P1", "P2", "P3", "monitor"].includes(params.tier)) {
    conditions.push(eq(leads.scoreTier, params.tier));
  }

  // "Has demand evidence" = at least one detected signal on the school.
  const hasSignal = exists(
    db.select({ one: signals.id }).from(signals).where(eq(signals.schoolId, schools.id)),
  );
  if (intentFilter === "with") conditions.push(hasSignal);
  if (intentFilter === "without") conditions.push(not(hasSignal));

  const filtered = Boolean(
    params.q ||
      params.state ||
      params.stage ||
      params.min_score ||
      params.territory ||
      params.tier ||
      intentFilter !== "all",
  );

  const allRows = await db
    .select({
      id: leads.id,
      score: leads.score,
      tier: leads.scoreTier,
      stage: leads.stage,
      summary: leads.summary,
      schoolName: schools.name,
      schoolType: schools.type,
      isBranch: schools.isBranch,
      state: schools.state,
      crawlStatus: schools.crawlStatus,
    })
    .from(leads)
    .innerJoin(schools, eq(leads.schoolId, schools.id))
    .where(and(...conditions))
    .orderBy(desc(leads.score), desc(leads.updatedAt))
    .limit(500);

  // Territory filtering happens in JS, post-fetch, against the same pure
  // `isInTerritory` function used on /deals — never pushed into the SQL
  // WHERE clause (avoids NOT IN null-handling foot-guns).
  const rows = allRows.filter((row) => {
    if (params.territory === "in") return isInTerritory(row.state, auth.tenant.settings.territoryStates);
    if (params.territory === "out") return !isInTerritory(row.state, auth.tenant.settings.territoryStates);
    return true;
  });

  return (
    <div>
      <div className="mb-6 flex items-center gap-3">
        <h1 className="text-2xl font-semibold">Leads</h1>
        {filtered && (
          <Link href="/leads" className="rounded-full bg-primary/15 px-3 py-1 text-xs text-primary-hi hover:bg-primary/25">
            filtered — clear ✕
          </Link>
        )}
      </div>

      {/* This page's other filters (q/state/stage/min_score) are driven
          entirely by query-string links elsewhere in the app rather than a
          form on this page — there is no pre-existing filter form here to
          extend. This form carries those params through as hidden fields so
          picking a territory doesn't drop them. */}
      <form method="GET" className="mb-4 flex flex-wrap items-center gap-2">
        <input type="hidden" name="q" value={params.q ?? ""} />
        <input type="hidden" name="state" value={params.state ?? ""} />
        <input type="hidden" name="stage" value={params.stage ?? ""} />
        <input type="hidden" name="min_score" value={params.min_score ?? ""} />
        <select
          name="tier"
          defaultValue={params.tier ?? ""}
          className="rounded-md border border-edge px-2 py-1.5 text-sm"
        >
          <option value="">All tiers</option>
          <option value="P1">P1 — review today</option>
          <option value="P2">P2 — review this week</option>
          <option value="P3">P3 — research / nurture</option>
          <option value="monitor">Monitor</option>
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
        {hasBuyerIntent ? (
          <select
            name="intent"
            defaultValue={intentFilter === "all" ? "" : intentFilter}
            className="rounded-md border border-edge px-2 py-1.5 text-sm"
          >
            <option value="">Any buyer intent</option>
            <option value="with">With intent evidence</option>
            <option value="without">Without intent evidence</option>
          </select>
        ) : (
          // Upsell surface: the control is visible but inert, so the
          // capability is discoverable without being given away.
          <span
            title="Buyer intent is not enabled on this workspace."
            className="cursor-not-allowed rounded-md border border-dashed border-edge px-2 py-1.5 text-sm text-muted/70"
          >
            Buyer intent — not enabled
          </span>
        )}
        <button
          type="submit"
          className="rounded-md border border-edge px-3 py-1.5 text-sm text-ink/85 hover:bg-raised"
        >
          Filter
        </button>
      </form>

      <div className="overflow-hidden rounded-xl border border-edge bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-raised/40 text-left text-muted">
              <tr>
                <th className="px-4 py-2">{vocab.noun}</th>
                <th className="px-4 py-2">Type</th>
                <th className="px-4 py-2">State</th>
                <th className="px-4 py-2">Tier</th>
                <th className="px-4 py-2">Score</th>
                <th className="px-4 py-2">Stage</th>
                <th className="px-4 py-2">Crawl</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-edge/60 hover:bg-raised">
                  <td className="px-4 py-2">
                    <Link href={`/leads/${row.id}`} className="font-medium text-primary-hi hover:underline">
                      {row.schoolName}
                    </Link>
                    {!isInTerritory(row.state, auth.tenant.settings.territoryStates) && (
                      <span className="ml-2 rounded-full bg-amber/15 px-2 py-0.5 text-xs text-amber">
                        Out of territory
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2">
                    {accountTypeLabel(vocab, row.schoolType)}
                    {row.isBranch && (
                      <span className="ml-1 text-[10px] text-muted/80" title={branchTitle}>
                        branch
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2">{row.state ?? "—"}</td>
                  <td className="px-4 py-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        row.tier === "P1"
                          ? "bg-teal/20 text-teal"
                          : row.tier === "P2"
                            ? "bg-primary-hi/20 text-primary-hi"
                            : row.tier === "P3"
                              ? "bg-amber/20 text-amber"
                              : "bg-raised text-muted"
                      }`}
                    >
                      {(row.tier ?? "—").toUpperCase()}
                    </span>
                  </td>
                  <td className="px-4 py-2 font-semibold">{row.score}</td>
                  <td className="px-4 py-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs ${STAGE_COLORS[row.stage] ?? ""}`}>
                      {row.stage}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-muted">{row.crawlStatus}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-muted/70">
                    No leads yet.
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
