/** Turn captured sponsors into accounts we can actually work.
 *
 * A sponsor becomes an ordinary `schools` row with `type = 'company'`, so it
 * inherits the whole pipeline — crawl, contacts, score, draft, approve —
 * rather than growing a second one beside it. `event_sponsors` records the
 * relationship and, crucially, the page the claim came from.
 *
 * Two rules the sponsor wall forced:
 *
 *  - A sponsor with no link of its own is kept as a NAME ONLY. There is
 *    nothing to crawl, and inventing `dominos.com` from "Domino's Pizza"
 *    would eventually send mail to a company we never actually found.
 *  - The same company sponsoring two events is ONE account. Matching is by
 *    website host first (exact and cheap), then by normalised name.
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { schools, eventSponsors } from "@/db/schema";

/** A sponsor on its way into the database. Wider than `CapturedSponsor` by
 * one member: `manual` covers a person typing a sponsor in, which no reader
 * can produce. */
export interface SponsorInput {
  name: string;
  url: string | null;
  via: "jsonld" | "section" | "text" | "manual";
}

export interface SponsorLinkResult {
  schoolId: string;
  name: string;
  /** True when this call created the account (vs. matched an existing one). */
  created: boolean;
  /** True when the sponsor is now linked to the event by this call. */
  linked: boolean;
  /** Set when there is a site worth crawling — the caller enqueues it. */
  crawlUrl: string | null;
}

/** Host without `www.`, or null. The identity key for a company account. */
export function sponsorHost(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

/** Fold a company name to something two spellings of the same company
 * agree on: case, punctuation, and the legal suffix all drop out, so
 * "Domino's Pizza, Inc." and "Dominos Pizza" match. */
export function normalizeSponsorName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(inc|llc|ltd|co|corp|corporation|company|group|holdings)\b\.?/g, "")
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

/** Create-or-match sponsor accounts and link them to the event.
 *
 * Idempotent: running it twice over the same capture links nothing new and
 * creates nothing new, which matters because re-reading a page is the normal
 * way to pick up sponsors added since last time.
 */
export async function linkSponsorsToEvent(
  tenantId: string,
  eventId: string,
  sponsors: SponsorInput[],
  opts: { state?: string | null } = {},
): Promise<SponsorLinkResult[]> {
  if (sponsors.length === 0) return [];

  // One read of this tenant's companies, then match in memory — a query per
  // sponsor would be 30 round trips for one sponsor wall.
  const existing = await db
    .select({
      id: schools.id,
      name: schools.name,
      websiteUrl: schools.websiteUrl,
    })
    .from(schools)
    .where(and(eq(schools.tenantId, tenantId), eq(schools.type, "company")));

  const byHost = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const row of existing) {
    const host = sponsorHost(row.websiteUrl);
    if (host && !byHost.has(host)) byHost.set(host, row.id);
    const key = normalizeSponsorName(row.name);
    if (key && !byName.has(key)) byName.set(key, row.id);
  }

  const results: SponsorLinkResult[] = [];
  const seen = new Set<string>();

  for (const sponsor of sponsors) {
    const host = sponsorHost(sponsor.url);
    const nameKey = normalizeSponsorName(sponsor.name);
    if (!nameKey) continue;

    // The same wall can list a company twice (a logo and a text link).
    const dedupeKey = host ?? nameKey;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    let schoolId = (host ? byHost.get(host) : undefined) ?? byName.get(nameKey);
    let created = false;

    if (!schoolId) {
      const [row] = await db
        .insert(schools)
        .values({
          tenantId,
          name: sponsor.name,
          type: "company",
          websiteUrl: sponsor.url ?? null,
          // The event's state is the best available guess at where the
          // sponsor operates; it is a hint for territory, not an address,
          // and city is deliberately left empty rather than invented.
          state: opts.state ?? null,
          source: "manual",
          // Nothing to crawl without a site. "exhausted" is the existing
          // way to say "we have tried what we can" without pretending the
          // crawl failed.
          crawlStatus: sponsor.url ? "pending" : "exhausted",
        })
        .returning({ id: schools.id });
      schoolId = row.id;
      created = true;
      if (host) byHost.set(host, schoolId);
      byName.set(nameKey, schoolId);
    }

    const inserted = await db
      .insert(eventSponsors)
      .values({
        tenantId,
        eventId,
        schoolId,
        via: sponsor.via,
        sourceUrl: sponsor.url ?? null,
      })
      .onConflictDoNothing({ target: [eventSponsors.eventId, eventSponsors.schoolId] })
      .returning({ id: eventSponsors.id });

    results.push({
      schoolId,
      name: sponsor.name,
      created,
      linked: inserted.length > 0,
      crawlUrl: created ? (sponsor.url ?? null) : null,
    });
  }

  return results;
}
