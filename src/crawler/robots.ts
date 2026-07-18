/** robots.txt handling: fetched once per domain, cached in the domains
 * table, honored for allow/deny + crawl-delay. */
import robotsParser from "robots-parser";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { domains } from "@/db/schema";

export const USER_AGENT =
  "PaperclipBot/0.1 (+https://dxd-sales.example/bot; bizdev research crawler)";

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
