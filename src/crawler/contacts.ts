/** Contact discovery from a school's own site: mailto links + obfuscated
 * emails, matched with names/titles from surrounding context. Only titles on
 * the allowlist become contacts. No purchased lists; inferred (guessed)
 * emails are stored flagged and BLOCKED from the send path. */
import { findObfuscatedEmails } from "./extract";
import type { CrawlResult } from "./fetch";
import type { AccountType } from "@/db/schema/schools";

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

/** Titles worth emailing at a SPONSOR company — the people who own an
 * activation budget.
 *
 * A separate allowlist rather than more entries on the school one: the
 * school list is what keeps a college's 200-person directory down to the
 * dozen people worth writing to, and "Marketing Manager" at a university is
 * not who we want. At a dealership or a beverage brand it is exactly who we
 * want. Which list applies is decided by the account's type. */
const SPONSOR_TITLE_PATTERNS: { pattern: RegExp; title: string }[] = [
  { pattern: /sponsorship\s*(manager|director|lead|coordinator)?/i, title: "Sponsorship Manager" },
  { pattern: /partnerships?\s*(manager|director|lead|coordinator)?/i, title: "Partnerships Manager" },
  { pattern: /experiential\s*(marketing)?/i, title: "Experiential Marketing" },
  { pattern: /brand\s*(manager|director|activation|marketing)/i, title: "Brand Manager" },
  { pattern: /event\s*(marketing|manager|director|coordinator|producer)/i, title: "Event Marketing" },
  { pattern: /activation(s)?\s*(manager|lead|director)?/i, title: "Activation Manager" },
  { pattern: /field\s*marketing/i, title: "Field Marketing" },
  { pattern: /trade\s*show/i, title: "Trade Show Manager" },
  { pattern: /(marketing|communications)\s*(manager|director|vp|vice president|head)/i, title: "Marketing Manager" },
  { pattern: /(vp|vice president|head)\s+of\s+(marketing|partnerships|sponsorship|brand)/i, title: "VP Marketing" },
  { pattern: /(chief marketing officer|\bcmo\b)/i, title: "CMO" },
  { pattern: /(general manager|owner|president)/i, title: "Owner / GM" },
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

/** Inboxes that are generic at a SCHOOL but are the front door at a
 * company.
 *
 * `marketing@`, `events@` and `sponsorship@` are on the blocklist because
 * of what they mean on a .edu — a department, never a person. At a
 * dealership or a regional brand they are frequently the ONLY published
 * address, and they are read by the person who owns the activation budget.
 * Blocking them there would leave the sponsor motion with no route in at
 * all, which is the difference between a list of company names and a list
 * of companies we can actually write to. */
const COMPANY_ALLOWED_LOCALPARTS = new Set([
  "marketing", "events", "sponsorship", "sponsorships", "partnerships",
  "partner", "partners", "brand",
  // `sales`, `president`, `media`, `communications` and `pr` were allowed
  // in the first version and immediately let junk through on the live run
  // — sales@ and ussales@ at a sanitation contractor, reaching an order
  // desk. Narrowed to inboxes that only exist because someone handles
  // sponsorship enquiries.
]);

/** Inboxes a company publishes that are emphatically not a sponsorship
 * route. Drawn from what the first 29 sponsor accounts actually produced:
 * customer care, gift cards, supplier diversity, a privacy opt-out. */
const COMPANY_GENERIC_LOCALPARTS = new Set([
  "customercare", "customerservice", "customerservices", "custserv",
  "clientservices", "clientserv", "snclientserv", "community",
  "supplierdiversity", "giftcards", "giftcard", "orders", "billing",
  "accounts", "accounting", "invoices", "feedback", "privacy", "legal",
  "investors", "ir", "vendors", "procurement", "purchasing", "returns",
  "warranty", "qa", "quality", "safety", "compliance", "sales", "ussales",
]);

/** True when the local part is a shared/departmental inbox rather than a
 * person. Exported so the send gate and manual entry apply one rule.
 *
 * `accountType` decides which rule: pass the account's type where it is
 * known. It defaults to the school rule, so every existing caller keeps its
 * present behaviour exactly. */
export function isGenericLocalpart(localpart: string, accountType?: AccountType): boolean {
  const lp = localpart.toLowerCase();
  if (accountType === "company") {
    if (COMPANY_GENERIC_LOCALPARTS.has(lp)) return true;
    if (/^(customer|client)/.test(lp)) return true;
    if (COMPANY_ALLOWED_LOCALPARTS.has(lp)) return false;
  }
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

function matchTitle(context: string, accountType?: AccountType): string | null {
  const patterns = accountType === "company" ? SPONSOR_TITLE_PATTERNS : TITLE_PATTERNS;
  for (const { pattern, title } of patterns) {
    if (pattern.test(context)) return title;
  }
  return null;
}

export function discoverContacts(
  crawl: CrawlResult,
  accountType?: AccountType,
): DiscoveredContact[] {
  const byEmail = new Map<string, DiscoveredContact>();

  for (const m of crawl.mailtos) {
    const local = m.email.split("@")[0];
    if (isGenericLocalpart(local, accountType)) continue;
    const title = matchTitle(m.context, accountType);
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
    // A company publishes its people under /team, /leadership or /about —
    // it has no /faculty. Using the school pattern on a sponsor site skips
    // every page that would have had a contact on it.
    const peoplePages =
      accountType === "company"
        ? /team|leadership|about|contact|people|management|staff|our-company/
        : /staff|directory|faculty|contact|athletic|esport/;
    if (!peoplePages.test(urlLower)) continue;
    for (const email of findObfuscatedEmails(page.text)) {
      if (byEmail.has(email)) continue;
      const local = email.split("@")[0];
      if (isGenericLocalpart(local, accountType)) continue;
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
