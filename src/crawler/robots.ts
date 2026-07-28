/** robots.txt handling: fetched once per domain, cached in the domains
 * table, honored for allow/deny + crawl-delay. */
import robotsParser from "robots-parser";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { domains } from "@/db/schema";

/** Identify ourselves honestly, at a URL that actually resolves.
 *
 * The product token `PaperclipBot` must NOT change: robots-parser matches
 * allow/deny rules and crawl-delay on it, so renaming it would silently
 * alter how we read the robots.txt of any site that has written a rule for
 * us. Only the contact URL is configurable.
 *
 * Setting an honest contact URL is the right thing to do, but expect it to
 * recover nothing: the sites blocking us (umich.edu, emich.edu) return 403
 * to a full browser User-Agent from this machine too, so the block is by
 * IP/ASN or TLS fingerprint, not by what we call ourselves. */
export const USER_AGENT =
  process.env.CRAWLER_USER_AGENT ??
  "PaperclipBot/0.1 (+https://digitaldisconnections.com/bot; bizdev research crawler)";

const ROBOTS_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const DEFAULT_CRAWL_DELAY_MS = 2000;
const MAX_CRAWL_DELAY_MS = 30_000;

export async function getDomainState(domain: string) {
  const [row] = await db.select().from(domains).where(eq(domains.domain, domain));
  if (row && row.robotsFetchedAt && Date.now() - row.robotsFetchedAt.getTime() < ROBOTS_TTL_MS) {
    return row;
  }

  let robotsTxt = "";
  try {
    const res = await fetch(`https://${domain}/robots.txt`, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(10_000),
      redirect: "follow",
    });
    if (res.ok) robotsTxt = await res.text();
  } catch {
    // Unreachable robots.txt -> treat as allow-all, default delay.
  }

  const parser = robotsParser(`https://${domain}/robots.txt`, robotsTxt);
  const declaredDelay = parser.getCrawlDelay(USER_AGENT);
  const crawlDelayMs = Math.min(
    MAX_CRAWL_DELAY_MS,
    Math.max(DEFAULT_CRAWL_DELAY_MS, (declaredDelay ?? 0) * 1000),
  );

  const values = {
    domain,
    robotsTxt,
    robotsFetchedAt: new Date(),
    crawlDelayMs,
  };
  const [updated] = await db
    .insert(domains)
    .values(values)
    .onConflictDoUpdate({ target: domains.domain, set: values })
    .returning();
  return updated;
}

export function isAllowed(robotsTxt: string | null, domain: string, url: string): boolean {
  if (!robotsTxt) return true;
  const parser = robotsParser(`https://${domain}/robots.txt`, robotsTxt);
  return parser.isAllowed(url, USER_AGENT) !== false;
}
