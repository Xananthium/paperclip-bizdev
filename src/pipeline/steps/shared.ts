import { and, eq, isNull } from "drizzle-orm";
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
  // Each instance runs one vertical; PACK_KEY selects it (default stays
  // esports-simracing so the live deployment needs no env change), the same
  // env the seed uses — so a custom vertical pack becomes the active hunter
  // with no code change.
  const packKey = process.env.PACK_KEY ?? "esports-simracing";
  const [pack] = await db
    .select()
    .from(industryPacks)
    .where(eq(industryPacks.key, packKey));
  if (!pack) throw new Error(`${packKey} pack not seeded`);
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
  /** When the evidence was last seen on the live site — re-detection
   * refreshes this, so age here is real staleness, not first-sighting age. */
  detectedAt: Date;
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
      detectedAt: signals.detectedAt,
    })
    .from(signals)
    .innerJoin(signalDefs, eq(signals.signalDefId, signalDefs.id))
    .where(and(eq(signals.schoolId, schoolId), isNull(signals.invalidatedAt)));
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
/** Moved to @/templates/slots so the template layer can use it without
 * pulling in the database. Re-exported here because the pipeline steps and
 * their tests import it from this module. */
export { resolveGreetingName } from "@/templates/slots";


export async function sendableContact(tenantId: string, schoolId: string) {
  const { isGenericLocalpart } = await import("@/crawler/contacts");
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
      !isGenericLocalpart(c.email.split("@")[0]),
  );
  return sendable.sort((a, b) => (a.title && !b.title ? -1 : !a.title && b.title ? 1 : 0))[0] ?? null;
}
