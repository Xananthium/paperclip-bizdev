import Link from "next/link";
import { redirect } from "next/navigation";
import { and, desc, eq, exists, inArray, not, or, sql } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { schools, leads, contacts, enrichmentAttempts } from "@/db/schema";
import { GENERIC_LOCALPARTS } from "@/crawler/contacts";
import { GapActions } from "../_components/GapActions";

export const dynamic = "force-dynamic";

/** Why this account has nobody to email, in the words a human needs.
 * `crawlStatus` answers "could we read the site?" and the attempts log
 * answers "what did we try?" — they are different questions and the page
 * shows both. */
const STATUS_COPY: Record<string, { label: string; hint: string; className: string }> = {
  blocked: {
    label: "Site blocks us",
    hint: "Their firewall refuses automated visitors — a real browser is blocked too. Paste the athletics site.",
    className: "bg-danger/15 text-danger",
  },
  unreachable: {
    label: "Site unreachable",
    hint: "The site did not respond. We retry automatically; if it stays down, add a contact by hand.",
    className: "bg-amber/15 text-amber",
  },
  exhausted: {
    label: "Nothing found",
    hint: "We read the site and every route we know, and there was no usable address on it.",
    className: "bg-raised text-ink/70",
  },
  crawled: {
    label: "Read, no contact",
    hint: "The site was readable but no sendable address was found.",
    className: "bg-raised text-ink/70",
  },
};

export default async function GapsPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");

  // "No sendable contact" is the honest definition of the gap: a school can
  // hold hundreds of contact rows and still be uncontactable if every one
  // is a shared inbox. Mirrors sendableContact's rule.
  const hasSendableContact = exists(
    db
      .select({ one: contacts.id })
      .from(contacts)
      .where(
        and(
          eq(contacts.schoolId, schools.id),
          eq(contacts.emailConfidence, "found"),
          not(
            inArray(
              sql`lower(split_part(${contacts.email}, '@', 1))`,
              [...GENERIC_LOCALPARTS],
            ),
          ),
        ),
      ),
  );

  const rows = await db
    .select({
      schoolId: schools.id,
      leadId: leads.id,
      name: schools.name,
      state: schools.state,
      websiteUrl: schools.websiteUrl,
      athleticsUrl: schools.athleticsUrl,
      crawlStatus: schools.crawlStatus,
      score: leads.score,
      contactCount: sql<number>`(
        SELECT count(*)::int FROM ${contacts} WHERE ${contacts.schoolId} = ${schools.id}
      )`,
      tactics: sql<string[]>`(
        SELECT coalesce(array_agg(DISTINCT ${enrichmentAttempts.tactic}), '{}')
        FROM ${enrichmentAttempts} WHERE ${enrichmentAttempts.schoolId} = ${schools.id}
      )`,
    })
    .from(schools)
    .leftJoin(leads, eq(leads.schoolId, schools.id))
    .where(and(eq(schools.tenantId, auth.tenant.id), not(hasSendableContact)))
    .orderBy(desc(leads.score), schools.name)
    .limit(500);

  const blocked = rows.filter((r) => r.crawlStatus === "blocked" || r.crawlStatus === "unreachable");

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-baseline gap-3">
        <h1 className="text-2xl font-semibold">Needs research</h1>
        <span className="text-sm text-muted">{rows.length} accounts</span>
      </div>
      <p className="mb-6 max-w-3xl text-sm text-muted">
        Accounts with no address we can send to. They are real prospects — they just need a person
        for a minute. The fastest fix for most is pasting the school&apos;s athletics site, because
        that is where college coach contacts live and it is usually a different domain we were never
        told about.
      </p>

      {blocked.length > 0 && (
        <div className="mb-6 rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm">
          <span className="font-medium text-amber">{blocked.length} of these block our crawler.</span>{" "}
          <span className="text-ink/85">
            No amount of retrying fixes that — their firewall refuses a real browser too. Pasting an
            athletics URL is the whole job, and it takes about a minute each.
          </span>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-edge bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="bg-raised/40 text-left text-muted">
              <tr>
                <th className="px-4 py-2">School</th>
                <th className="px-4 py-2">State</th>
                <th className="px-4 py-2 text-right">Score</th>
                <th className="px-4 py-2">Why</th>
                <th className="px-4 py-2">Tried</th>
                <th className="px-4 py-2">Do something</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const status = STATUS_COPY[row.crawlStatus] ?? {
                  label: row.crawlStatus,
                  hint: "",
                  className: "bg-raised text-ink/70",
                };
                return (
                  <tr key={row.schoolId} className="border-t border-edge/60 align-top first:border-t-0">
                    <td className="px-4 py-3">
                      {row.leadId ? (
                        <Link href={`/leads/${row.leadId}`} className="text-primary-hi hover:underline">
                          {row.name}
                        </Link>
                      ) : (
                        row.name
                      )}
                      {row.websiteUrl && (
                        <a
                          href={row.websiteUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="ml-2 text-xs text-muted hover:underline"
                        >
                          site ↗
                        </a>
                      )}
                      {row.contactCount > 0 && (
                        <div className="mt-0.5 text-xs text-muted/80">
                          {row.contactCount} contact{row.contactCount === 1 ? "" : "s"} on file, none
                          sendable
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-muted">{row.state ?? "—"}</td>
                    <td className="px-4 py-3 text-right font-medium">{row.score ?? 0}</td>
                    <td className="px-4 py-3">
                      <span className={`rounded-full px-2 py-0.5 text-xs ${status.className}`}>
                        {status.label}
                      </span>
                      <div className="mt-1 max-w-xs text-xs text-muted/80">{status.hint}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted">
                      {row.tactics.length > 0
                        ? row.tactics.map((t) => t.replace(/_/g, " ")).join(", ")
                        : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <GapActions
                        schoolId={row.schoolId}
                        schoolName={row.name}
                        athleticsUrl={row.athleticsUrl}
                      />
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-muted/70">
                    Nothing needs research — every account has someone to send to.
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
