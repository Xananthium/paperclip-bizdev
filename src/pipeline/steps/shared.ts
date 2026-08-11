import { and, count, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db } from "@/db/client";
import {
  schools,
  leads,
  tenants,
  industryPacks,
  signalDefs,
  signals,
  contacts,
  emails,
  emailEvents,
  suppressions,
  type LeadStage,
  type AccountType,
  signalVisible,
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
  /** Pack-authored outreach observation (signal_defs.evidence_phrase). */
  evidencePhrase: string | null;
  /** Interchangeable wordings (signal_defs.evidence_phrases). */
  evidencePhrases: string[] | null;
  /** Scoring weight — lets drafting pick the strongest signal, not DB order. */
  weight: number;
  /** When the evidence was last seen on the live site — re-detection
   * refreshes this, so age here is real staleness, not first-sighting age. */
  detectedAt: Date;
}

/** Should a multi-step sequence stop instead of drafting/sending its next
 * touch? Returns the stop reason, or null to proceed. Checked at DRAFT time
 * (the next step runs days after the last send — a reply may have landed)
 * and again at SEND time (the spec's "recheck authoritative events
 * immediately before sending"). Deterministic code, not the model, enforces
 * this. */
export async function sequenceShouldStop(
  tenantId: string,
  leadId: string,
  schoolId: string,
): Promise<string | null> {
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId));
  if (!lead) return "lead_missing";
  if (lead.stage === "replied" || lead.stage === "won" || lead.stage === "lost") {
    return `lead_stage_${lead.stage}`;
  }

  const [replied] = await db
    .select({ id: emails.id })
    .from(emails)
    .where(and(eq(emails.leadId, leadId), isNotNull(emails.repliedAt)))
    .limit(1);
  if (replied) return "reply_received";

  const contactEmails = (
    await db
      .select({ email: contacts.email })
      .from(contacts)
      .where(and(eq(contacts.tenantId, tenantId), eq(contacts.schoolId, schoolId)))
  )
    .map((c) => c.email?.toLowerCase())
    .filter((e): e is string => !!e);
  if (contactEmails.length > 0) {
    const [suppressed] = await db
      .select({ id: suppressions.id })
      .from(suppressions)
      .where(
        and(eq(suppressions.tenantId, tenantId), inArray(suppressions.email, contactEmails)),
      )
      .limit(1);
    if (suppressed) return "suppressed";
  }

  const health = await sendingHealthDegraded(tenantId);
  if (health) return "sending_health_degraded";

  return null;
}

/** Trailing bounce-rate window per tenant (blueprint §8.2's "sending/
 * authentication/compliance health is degraded" stop). Deliberately simple
 * and deterministic: over the last HEALTH_WINDOW sent emails, a bounce rate
 * at/above HEALTH_MAX_BOUNCE_RATE pauses all sequence progression until the
 * rate recovers (older sends age out of the window). Small samples don't
 * trip it — a 1-bounce/10-send morning is noise, not degradation. */
const HEALTH_WINDOW = 50;
const HEALTH_MIN_SAMPLE = 10;
const HEALTH_MAX_BOUNCE_RATE = 0.05;

export async function sendingHealthDegraded(tenantId: string): Promise<boolean> {
  const recent = await db
    .select({ id: emails.id })
    .from(emails)
    .where(and(eq(emails.tenantId, tenantId), eq(emails.status, "sent")))
    .orderBy(desc(emails.sentAt))
    .limit(HEALTH_WINDOW);
  if (recent.length < HEALTH_MIN_SAMPLE) return false;
  const [bounced] = await db
    .select({ n: count() })
    .from(emailEvents)
    .where(
      and(
        inArray(
          emailEvents.emailId,
          recent.map((e) => e.id),
        ),
        eq(emailEvents.type, "bounce"),
      ),
    );
  return Number(bounced?.n ?? 0) / recent.length >= HEALTH_MAX_BOUNCE_RATE;
}

/** Pack-authored targeting lane (config.lanes). One matching source of truth
 * for summaries AND template routing so a lead is never summarized as one
 * lane and drafted as another. */
export interface PackLane {
  key: string;
  label: string;
  priority?: number;
  hypothesis?: string;
  reasonsWrong?: string;
  unknowns?: string;
  signalKeys?: string[];
}

export function packLanes(packConfig: unknown): PackLane[] {
  return ((packConfig ?? {}) as { lanes?: PackLane[] }).lanes ?? [];
}

/** The lane owning the STRONGEST detected signal (by weight); ties between
 * lanes claiming the same signal break toward the higher-priority lane.
 * Null when no detected signal belongs to any lane. */
export function matchLane(lanes: PackLane[], detected: DetectedSignal[]): PackLane | null {
  const strongestFirst = [...detected].sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0));
  for (const sig of strongestFirst) {
    const claiming = lanes.filter((l) => l.signalKeys?.includes(sig.key));
    if (claiming.length > 0) {
      return claiming.sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99))[0];
    }
  }
  return null;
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
      evidencePhrase: signalDefs.evidencePhrase,
      evidencePhrases: signalDefs.evidencePhrases,
      weight: signalDefs.defaultWeight,
      detectedAt: signals.detectedAt,
    })
    .from(signals)
    .innerJoin(signalDefs, eq(signals.signalDefId, signalDefs.id))
    // Vetoed evidence is invisible everywhere: summaries and drafts must
    // agree with scoring about what evidence exists.
    .where(and(eq(signals.schoolId, schoolId), signalVisible()));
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


/** Pure send-eligibility rule, account-type aware. The generic-localpart rule
 * differs by account type (marketing@ is sendable at a company, never at a
 * school) — the same rule discover-contacts already applies at store time, so
 * an address stored under the company rule must not be re-blocked at send. */
export async function pickSendableContact(
  rows: (typeof contacts.$inferSelect)[],
  accountType?: AccountType,
) {
  const { isGenericLocalpart } = await import("@/crawler/contacts");
  // Only "found" (scraped-verbatim) emails may be sent to; never generic
  // inboxes (admissions@, info@ …); prefer titled people.
  const sendable = rows.filter(
    (c) =>
      c.email &&
      c.emailConfidence === "found" &&
      !isGenericLocalpart(c.email.split("@")[0], accountType),
  );
  return sendable.sort((a, b) => (a.title && !b.title ? -1 : !a.title && b.title ? 1 : 0))[0] ?? null;
}

export async function sendableContact(tenantId: string, schoolId: string) {
  const rows = await db
    .select()
    .from(contacts)
    .where(and(eq(contacts.tenantId, tenantId), eq(contacts.schoolId, schoolId)));
  // Tolerate a missing school row (dev fixtures): undefined type = the strict
  // education rule, which never widens what is sendable.
  const [school] = await db.select().from(schools).where(eq(schools.id, schoolId));
  return pickSendableContact(rows, school?.type);
}
