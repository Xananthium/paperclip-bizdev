import Link from "next/link";
import { redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { leads, schools } from "@/db/schema";

export const dynamic = "force-dynamic";

const STAGE_COLORS: Record<string, string> = {
  new: "bg-zinc-100 text-zinc-600",
  crawled: "bg-sky-100 text-sky-700",
  qualified: "bg-amber-100 text-amber-700",
  contacts_found: "bg-amber-100 text-amber-700",
  drafted: "bg-purple-100 text-purple-700",
  approved: "bg-indigo-100 text-indigo-700",
  sent: "bg-blue-100 text-blue-700",
  replied: "bg-green-100 text-green-700",
  won: "bg-green-200 text-green-800",
  lost: "bg-red-100 text-red-700",
};

export default async function LeadsPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");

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
    .where(eq(leads.tenantId, auth.tenant.id))
    .orderBy(desc(leads.score), desc(leads.updatedAt))
    .limit(500);

  return (
    <div>
      <h1 className="mb-6 text-2xl font-semibold">Leads</h1>
      <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-zinc-50 text-left text-zinc-500">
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
              <tr key={row.id} className="border-t border-zinc-100 hover:bg-zinc-50">
                <td className="px-4 py-2">
                  <Link href={`/leads/${row.id}`} className="font-medium text-indigo-600 hover:underline">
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
                <td className="px-4 py-2 text-zinc-500">{row.crawlStatus}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-zinc-400">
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
