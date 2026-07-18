/** Contact discovery from a school's own site: mailto links + obfuscated
 * emails, matched with names/titles from surrounding context. Only titles on
 * the allowlist become contacts. No purchased lists; inferred (guessed)
 * emails are stored flagged and BLOCKED from the send path. */
import { findObfuscatedEmails } from "./extract";
import type { CrawlResult } from "./fetch";

export interface DiscoveredContact {
  name: string | null;
  title: string | null;
  email: string;
  emailConfidence: "found";
  sourceUrl: string;
}

/** Titles worth emailing about esports/sim-racing (matched case-insensitively
 * inside the mailto's surrounding block text). */
const TITLE_PATTERNS: { pattern: RegExp; title: string }[] = [
  { pattern: /esports? (head )?(coach|advisor|director|coordinator)/i, title: "Esports Coach" },
  { pattern: /athletic director/i, title: "Athletic Director" },
  { pattern: /activities director/i, title: "Activities Director" },
  { pattern: /cte (director|coordinator)/i, title: "CTE Director" },
  { pattern: /career\s*(and|&)\s*technical/i, title: "CTE Director" },
  { pattern: /stem (director|coordinator|teacher)/i, title: "STEM Coordinator" },
  { pattern: /technology (director|coordinator)/i, title: "Technology Director" },
  { pattern: /\bit director\b/i, title: "IT Director" },
  { pattern: /principal/i, title: "Principal" },
  { pattern: /dean of students/i, title: "Dean of Students" },
  { pattern: /club (sponsor|advisor)/i, title: "Club Advisor" },
  { pattern: /gaming (club|team)/i, title: "Gaming Club Advisor" },
];

/** Very common non-person inboxes we skip. (Waynesburg test: a draft
 * targeted admissions@ — generic inboxes never convert and look spammy.)
 * Exported so the draft path can filter contacts stored before this list
 * grew. */
export const GENERIC_LOCALPARTS = new Set([
  "info", "office", "admin", "webmaster", "contact", "support", "noreply",
  "no-reply", "help", "frontdesk", "attendance", "registrar", "admissions",
  "admission", "financialaid", "finaid", "hr", "humanresources", "library",
  "bookstore", "alumni", "development", "advancement", "marketing",
  "communications", "media", "news", "events", "tickets", "security",
  "helpdesk", "it", "itsupport", "techsupport", "careers", "jobs",
  "president", "provost",
]);

function guessNameFromContext(context: string, email: string): string | null {
  // "Jane Smith – Athletic Director jsmith@..." → take capitalized pair(s)
  // appearing before the email/title.
  const nameRe = /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})\b/;
  const m = nameRe.exec(context);
  if (m) return m[1];
  // Fall back: derive from localpart like jane.smith@
  const local = email.split("@")[0];
  if (local.includes(".")) {
    const parts = local.split(".").filter((p) => p.length > 1);
    if (parts.length >= 2) {
      return parts
        .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
        .join(" ");
    }
  }
  return null;
}

function matchTitle(context: string): string | null {
  for (const { pattern, title } of TITLE_PATTERNS) {
    if (pattern.test(context)) return title;
  }
  return null;
}

export function discoverContacts(crawl: CrawlResult): DiscoveredContact[] {
  const byEmail = new Map<string, DiscoveredContact>();

  for (const m of crawl.mailtos) {
    const local = m.email.split("@")[0];
    if (GENERIC_LOCALPARTS.has(local)) continue;
    const title = matchTitle(m.context);
    const existing = byEmail.get(m.email);
    // Prefer entries where we matched an allowlisted title.
    if (existing && existing.title && !title) continue;
    byEmail.set(m.email, {
      name: guessNameFromContext(m.context, m.email),
      title,
      email: m.email,
      emailConfidence: "found",
      sourceUrl: m.sourceUrl,
    });
  }

  // Obfuscated emails from staff-directory-looking pages.
  for (const page of crawl.pagesVisited) {
    const urlLower = page.url.toLowerCase();
    if (!/staff|directory|faculty|contact|athletic|esport/.test(urlLower)) continue;
    for (const email of findObfuscatedEmails(page.text)) {
      if (byEmail.has(email)) continue;
      const local = email.split("@")[0];
      if (GENERIC_LOCALPARTS.has(local)) continue;
      byEmail.set(email, {
        name: guessNameFromContext(page.text.slice(0, 400), email),
        title: null,
        email,
        emailConfidence: "found",
        sourceUrl: page.url,
      });
    }
  }

  // Contacts with an allowlisted title first, then the rest.
  return Array.from(byEmail.values()).sort((a, b) => {
    if (a.title && !b.title) return -1;
    if (!a.title && b.title) return 1;
    return 0;
  });
}
