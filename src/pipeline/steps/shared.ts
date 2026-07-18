import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import {
  schools,
  leads,
  tenants,
  industryPacks,
  signalDefs,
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
