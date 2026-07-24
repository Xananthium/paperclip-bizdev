import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import {
  schools,
  leads,
  tenants,
  industryPacks,
  signalDefs,
  signals,
  contacts,
  type LeadStage,
} from "@/db/schema";

export async function getSchool(schoolId: string) {
  const [school] = await db.select().from(schools).where(eq(schools.id, schoolId));
  if (!school) throw new Error(`school ${schoolId} not found`);
  return school;
}

export async function getTenant(tenantId: string) {
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId));
  if (!tenant) throw new Error(`tenant ${tenantId} not found`);
  return tenant;
}

/** Phase 1: one global pack. Tenant-specific packs override by key later. */
export async function getPack() {
  const [pack] = await db
    .select()
    .from(industryPacks)
    .where(eq(industryPacks.key, "esports-simracing"));
  if (!pack) throw new Error("esports-simracing pack not seeded");
  return pack;
}

export async function getPackSignalDefs(packId: string) {
  return db.select().from(signalDefs).where(eq(signalDefs.packId, packId));
}

export interface DetectedSignal {
  key: string;
  label: string;
  matchedText: string;
  sourceUrl: string;
}

/** Detected signals for a school, independent of `leads.scoreBreakdown`'s
 * shape (which is now a union of the legacy flat array and the new
 * Explanation object) — callers that need to know WHICH signals were
 * detected (not the score itself) should use this instead of reading
 * scoreBreakdown. */
export async function getDetectedSignals(schoolId: string): Promise<DetectedSignal[]> {
  return db
    .select({
      key: signalDefs.key,
      label: signalDefs.label,
      matchedText: signals.matchedText,
      sourceUrl: signals.sourceUrl,
    })
    .from(signals)
    .innerJoin(signalDefs, eq(signals.signalDefId, signalDefs.id))
    .where(eq(signals.schoolId, schoolId));
}

export async function ensureLead(tenantId: string, schoolId: string) {
  const [existing] = await db
    .select()
    .from(leads)
    .where(and(eq(leads.tenantId, tenantId), eq(leads.schoolId, schoolId)));
  if (existing) return existing;
  const [created] = await db
    .insert(leads)
    .values({ tenantId, schoolId })
    .onConflictDoNothing()
    .returning();
  if (created) return created;
  const [raced] = await db
    .select()
    .from(leads)
    .where(and(eq(leads.tenantId, tenantId), eq(leads.schoolId, schoolId)));
  return raced;
}

export async function setLeadStage(leadId: string, stage: LeadStage) {
  await db
    .update(leads)
    .set({ stage, updatedAt: new Date() })
    .where(eq(leads.id, leadId));
}

/** Words that show up as the first token of a scraped "name" when what was
 * actually captured is a job title, a department, or page boilerplate (e.g.
 * "Office Manager", "Contact Us Via", "President Cody Morelock"). Matched
 * case-insensitively against the first whitespace-separated token only. */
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
  const first = trimmed.split(/\s+/)[0];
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

export async function sendableContact(tenantId: string, schoolId: string) {
  const { GENERIC_LOCALPARTS } = await import("@/crawler/contacts");
  const rows = await db
    .select()
    .from(contacts)
    .where(and(eq(contacts.tenantId, tenantId), eq(contacts.schoolId, schoolId)));
  // Only "found" (scraped-verbatim) emails may be sent to; never generic
  // inboxes (admissions@, info@ …); prefer titled people.
  const sendable = rows.filter(
    (c) =>
      c.email &&
      c.emailConfidence === "found" &&
      !GENERIC_LOCALPARTS.has(c.email.split("@")[0].toLowerCase()),
  );
  return sendable.sort((a, b) => (a.title && !b.title ? -1 : !a.title && b.title ? 1 : 0))[0] ?? null;
}
