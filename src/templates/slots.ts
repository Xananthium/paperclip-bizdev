/** The one place slots are built.
 *
 * Both the pipeline's draft step and the human composer fill templates, and
 * if they built slots separately they would drift — the composer would show
 * a preview that is not what the pipeline sends, which is worse than having
 * no preview at all. Everything that turns a school + contact into template
 * values lives here.
 */
import { buildEvidenceSentence } from "./render";

export interface SlotInputs {
  school: { name: string };
  contact: { name: string | null; title: string | null };
  lead: { id: string };
  tenant: { name: string; branding: { productName?: string; postalAddress?: string } };
  connection: { fromName: string | null } | null | undefined;
  detectedSignals: { key: string; label: string; matchedText: string }[];
  trackingToken: string;
  baseUrl: string;
}

/** Compose the sign-off block from the sender's (human) name and the
 * company/product name without repeating one inside the other — e.g. a
 * tenant named "CRM Demo" whose product is "CRM" must not sign off as
 * "CRM Demo\nCRM". Generic across tenants: not keyed to any tenant's name. */
export function buildSenderSignoff(senderName: string, senderCompany: string): string {
  const name = senderName.trim();
  const company = senderCompany.trim();
  if (!company || name.toLowerCase() === company.toLowerCase()) return name;
  if (name.toLowerCase().includes(company.toLowerCase())) return name;
  if (company.toLowerCase().includes(name.toLowerCase())) return company;
  return `${name}\n${company}`;
}

const GREETING_NAME_DENYLIST = new Set([
  "president", "vice", "director", "manager", "coordinator", "office",
  "department", "dept", "admissions", "admission", "health", "professions",
  "contact", "info", "information", "staff", "faculty", "dean", "chair",
  "chairman", "chairperson", "principal", "superintendent", "provost",
  "registrar", "chancellor", "coach", "advisor", "adviser", "teacher",
  "professor", "secretary", "assistant", "administrator", "administration",
  "services", "human", "resources", "technology", "athletics", "athletic",
  "activities", "club", "program", "committee", "board", "via", "us", "we",
  "team", "group", "division", "support", "help", "helpdesk", "webmaster",
  "admin", "hr", "it", "general", "main", "front", "desk", "communications",
  "marketing", "development", "advancement", "alumni", "library",
  "bookstore", "financial", "aid", "career", "careers", "student",
  "students", "parent", "parents", "welcome", "hello", "hi", "school",
  "college", "university", "district", "campus", "esports", "athletics",
  "recruiting", "recruitment", "enrollment", "cte", "stem", "gaming",
  "email",
  // Place and layout words: scraped cards often carry a location where a
  // name should be ("Second Floor", "Main Hall").
  "floor", "suite", "room", "building", "hall", "center", "centre", "north",
  "south", "east", "west", "second", "third", "fourth", "canvas", "content",
  "varsity", "junior", "senior", "head", "assistant", "associate", "office",
]);

/** Derive a first-name greeting from a scraped contact name, but only when
 * it's confidently a person's given name. Scraped "names" are frequently a
 * job title or department instead (e.g. "Office Manager", "Health
 * Professions"), and greeting those verbatim ("Hi Office,") reads as broken.
 * Prefer a false negative (fall back to a neutral "there") over guessing
 * wrong — this is deliberately a denylist + shape heuristic, not an attempt
 * to positively identify real names. */
export function resolveGreetingName(name: string | null | undefined): string | null {
  if (!name) return null;
  const trimmed = name.trim();
  if (!trimmed) return null;
  // A scraped "name" field is sometimes literally an email address rather
  // than a person's name — reject the whole string before token-splitting.
  if (/^\S+@\S+\.\S+$/.test(trimmed)) return null;

  // Scraped cards routinely append a title after a delimiter — "Brad
  // Cunningham (Technology Director)", "Maria, Esports Coach". Cut there
  // first, so the name-shape rule below judges the name and not the job.
  const nameOnly = trimmed.split(/[,(|–—]/)[0].trim();
  const tokens = nameOnly.split(/\s+/).filter(Boolean);
  // A trustworthy scrape looks like "Firstname Lastname". Anything longer is
  // usually a card that swallowed a title or a location — "Content Canvas
  // Baker", "Business Manager", "Second Floor" all produced real greetings
  // ("Hi Content,", "Hi Business,", "Hi Second,") before this rule existed.
  // Three-word real names lose out and fall back to "there"; that is the
  // intended trade, stated in the doc comment above.
  if (tokens.length < 1 || tokens.length > 2) return null;
  // The denylist must apply to EVERY token, not just the first: it was the
  // second word that gave away "Business Manager" and "Varsity Team".
  for (const token of tokens) {
    const word = token.replace(/[^A-Za-z'-]/g, "").toLowerCase();
    if (word && GREETING_NAME_DENYLIST.has(word)) return null;
  }

  const first = tokens[0];
  if (!first) return null;
  // Strip surrounding punctuation (commas, parens, etc.) a scrape might leave.
  const cleaned = first.replace(/[^A-Za-z'-]/g, "");
  if (cleaned.length < 2) return null;
  // Must look like a plain Title-Case word — rejects ALL-CAPS department
  // acronyms ("IT", "STEM") and oddly-cased scrape artifacts alike.
  const titleCase = cleaned[0].toUpperCase() + cleaned.slice(1).toLowerCase();
  if (cleaned !== titleCase) return null;
  if (GREETING_NAME_DENYLIST.has(cleaned.toLowerCase())) return null;
  // Belt-and-suspenders on top of the denylist entry above, in case denylist
  // logic changes later — "Email" must never resolve as a greeting name.
  if (cleaned.toLowerCase() === "email") return null;
  return cleaned;
}

export function buildSlots(input: SlotInputs): Record<string, string> {
  const greetingName = resolveGreetingName(input.contact.name) ?? "there";
  const senderName = input.connection?.fromName ?? input.tenant.name;
  const senderCompany = input.tenant.branding.productName ?? input.tenant.name;
  return {
    contact_greeting: `Hi ${greetingName}`,
    contact_title: input.contact.title ?? "",
    school_name: input.school.name,
    signal_evidence_sentence: buildEvidenceSentence(
      input.school.name,
      input.detectedSignals,
      input.lead.id,
    ),
    sender_signoff: buildSenderSignoff(senderName, senderCompany),
    sender_postal_address:
      input.tenant.branding.postalAddress ??
      "(set your postal address in Settings → Branding)",
    unsubscribe_url: `${input.baseUrl}/api/u/${input.trackingToken}`,
  };
}
