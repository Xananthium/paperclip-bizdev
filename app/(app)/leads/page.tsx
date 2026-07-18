import Link from "next/link";
import { redirect } from "next/navigation";
import { and, desc, eq, gte, ilike } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { leads, schools } from "@/db/schema";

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
  searchParams: Promise<{ q?: string; state?: string; stage?: string; min_score?: string }>;
}) {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const params = await searchParams;

  const conditions = [eq(leads.tenantId, auth.tenant.id)];
  if (params.q) conditions.push(ilike(schools.name, `%${params.q}%`));
  if (params.state) conditions.push(ilike(schools.state, params.state));
  if (params.stage) conditions.push(eq(leads.stage, params.stage as never));
  const minScore = Number(params.min_score);
  if (Number.isFinite(minScore) && params.min_score) conditions.push(gte(leads.score, minScore));

  const filtered = Boolean(params.q || params.state || params.stage || params.min_score);

  const rows = await db
    .select({
      id: leads.id,
      score: leads.score,
      stage: leads.stage,
      summary: leads.summary,
      schoolName: schools.name,
      schoolType: schools.type,
      state: schools.state,
      crawlStatus: schools.crawlStatus,
    })
    .from(leads)
    .innerJoin(schools, eq(leads.schoolId, schools.id))
    .where(and(...conditions))
    .orderBy(desc(leads.score), desc(leads.updatedAt))
    .limit(500);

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
      <div className="overflow-hidden rounded-xl border border-edge bg-surface">
        <table className="w-full text-sm">
          <thead className="bg-raised/40 text-left text-muted">
            <tr>
              <th className="px-4 py-2">School</th>
              <th className="px-4 py-2">Type</th>
              <th className="px-4 py-2">State</th>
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
                </td>
                <td className="px-4 py-2">{row.schoolType === "high_school" ? "HS" : "College"}</td>
                <td className="px-4 py-2">{row.state ?? "—"}</td>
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
                <td colSpan={6} className="px-4 py-8 text-center text-muted/70">
                  No leads yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
