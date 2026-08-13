/** Auto-assign a persona to a contact — ONLY when personaId is NULL, so a
 * human's manual pick is never overwritten by automation (clearing the
 * field re-opens auto-match). Called wherever contacts are created:
 * crawl-site, discover-contacts, the manual-entry API, the CSV importer;
 * plus the one-shot backfill in the seed. Cheap: one tenant persona list
 * per call site, matching is in-memory. */
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db/client";
import { contacts, personas } from "@/db/schema";
import { matchPersona, type MatchablePersona } from "./match";

export async function tenantPersonas(tenantId: string): Promise<MatchablePersona[]> {
  const rows = await db
    .select({ id: personas.id, tier: personas.tier, titleKeywords: personas.titleKeywords })
    .from(personas)
    .where(eq(personas.tenantId, tenantId));
  return rows;
}

/** Fill persona for every persona-less contact of a tenant (optionally one
 * school). Returns how many were assigned. */
export async function assignPersonasWhereEmpty(
  tenantId: string,
  schoolId?: string,
): Promise<number> {
  const list = await tenantPersonas(tenantId);
  if (list.length === 0) return 0;

  const rows = await db
    .select({ id: contacts.id, title: contacts.title })
    .from(contacts)
    .where(
      and(
        eq(contacts.tenantId, tenantId),
        isNull(contacts.personaId),
        ...(schoolId ? [eq(contacts.schoolId, schoolId)] : []),
      ),
    );

  let assigned = 0;
  for (const row of rows) {
    const match = matchPersona(row.title, list);
    if (!match) continue;
    await db
      .update(contacts)
      .set({ personaId: match.id })
      // Re-check NULL at write time: a human may have picked while we matched.
      .where(and(eq(contacts.id, row.id), isNull(contacts.personaId)));
    assigned += 1;
  }
  return assigned;
}
