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
  // Athletics-department shared inboxes. Found on real athletics sites once
  // the athletics tactic started reading them (U-M's mgoblue.com returned
  // 35 addresses, 9 of them departmental). Same reasoning as admissions@:
  // a shared inbox never converts and reads as spam.
  "athletics", "athletic", "athleticdevelopment", "athleticsdevelopment",
  "licensing", "mtickets", "boxoffice", "compliance", "equipment",
  "sportsinfo", "sportsinformation", "camps", "sportscamps", "recruiting",
  // Programme inboxes. `esports@butler.edu` was selected as a real draft's
  // recipient — the single most on-topic-looking address in the system and
  // still a shared mailbox that never converts.
  "esports", "esport", "gaming", "club", "clubs", "team", "teams",
  // Navigation and call-to-action text that becomes a mailto when a page
  // links "Read more" or "Apply" at an address. `more@baker.edu` was pulled
  // from a news article this way and queued for outreach.
  "more", "readmore", "read", "learn", "learnmore", "apply", "visit",
  "click", "here", "subscribe", "signup", "sign-up", "join", "donate",
  "give", "share", "print", "download", "search", "menu", "skip",
]);

/** Shared-inbox shapes an explicit list will always miss. Kept narrow and
 * anchored so a person named "Tickett" or "Campos" is not filtered out. */
const GENERIC_PATTERNS: RegExp[] = [
  /^ath-/, // ath-humanresources@
  /^(kids|youth)/, // kidsclub@, youthcamps@
  /tickets?$/, // footballtickets@
  /camps?$/, // hockeycamp@
  /^(info|contact|general)[._-]/, // info.athletics@
  /\.(mail|info)$/, // mgoblue.mail@
];

/** True when the local part is a shared/departmental inbox rather than a
 * person. Exported so the send gate and manual entry apply one rule. */
export function isGenericLocalpart(localpart: string): boolean {
  const lp = localpart.toLowerCase();
  if (GENERIC_LOCALPARTS.has(lp)) return true;
  return GENERIC_PATTERNS.some((re) => re.test(lp));
}

/** Athletics platforms give every staff member their own URL with the name
 * in the slug: `/staff-directory/nick-johnson/67`. When the surrounding
 * text yields nothing — which is the norm on those pages, where the name is
 * an image caption or a heading outside the mailto's block — the slug is
 * the most reliable name on the page.
 *
 * Deliberately conservative: two or three plain alphabetic parts only, so
 * `/staff-directory/coaching-staff` or `/sports/mens-basketball` cannot
 * become a person's name. */
function nameFromUrlSlug(sourceUrl: string): string | null {
  let segments: string[];
  try {
    segments = new URL(sourceUrl).pathname.split("/").filter(Boolean);
  } catch {
    return null;
  }
  // Section and sport words. A slug is only a name if NO part is one of
  // these — "mens-basketball" is two plausible-looking alphabetic parts and
  // would otherwise become the contact "Mens Basketball".
  const NON_NAME = new Set([
    "staff", "directory", "coaches", "coaching", "sports", "sport",
    "athletics", "athletic", "index", "profile", "roster", "team", "teams",
    "bio", "news", "schedule", "stats", "camps", "tickets", "about",
    "contact", "support", "information", "general",
    "mens", "womens", "men", "women", "coed", "junior", "varsity",
    "basketball", "football", "soccer", "baseball", "softball", "volleyball",
    "tennis", "golf", "track", "field", "hockey", "lacrosse", "swimming",
    "diving", "wrestling", "cross", "country", "rowing", "crew", "esports",
    "bowling", "gymnastics", "rugby", "cheer", "dance", "training",
  ]);
  for (const segment of segments) {
    if (NON_NAME.has(segment.toLowerCase())) continue;
    const parts = segment.split("-").filter(Boolean);
    if (parts.length < 2 || parts.length > 3) continue;
    if (!parts.every((p) => /^[a-z]{2,}$/i.test(p))) continue;
    if (parts.some((p) => NON_NAME.has(p.toLowerCase()))) continue;
    return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()).join(" ");
  }
  return null;
}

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
    if (isGenericLocalpart(local)) continue;
    const title = matchTitle(m.context);
    const existing = byEmail.get(m.email);
    // Prefer entries where we matched an allowlisted title.
    if (existing && existing.title && !title) continue;
    byEmail.set(m.email, {
      name: guessNameFromContext(m.context, m.email) ?? nameFromUrlSlug(m.sourceUrl),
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
      if (isGenericLocalpart(local)) continue;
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
