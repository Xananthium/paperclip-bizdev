import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { contacts, personas } from "@/db/schema";
import { withAuth } from "@/auth/api";

const patchSchema = z.object({
  /** null clears the assignment and re-opens auto-match for this contact. */
  personaId: z.string().uuid().nullable(),
});

/** Manual persona override on a contact — the human's pick always wins over
 * auto-matching (which only ever fills NULL). */
export const PATCH = withAuth(async (req, auth, params) => {
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  if (parsed.data.personaId) {
    const [persona] = await db
      .select({ id: personas.id })
      .from(personas)
      .where(and(eq(personas.id, parsed.data.personaId), eq(personas.tenantId, auth.tenant.id)));
    if (!persona) return NextResponse.json({ error: "unknown_persona" }, { status: 404 });
  }

  const [updated] = await db
    .update(contacts)
    .set({ personaId: parsed.data.personaId })
    .where(and(eq(contacts.id, params.id), eq(contacts.tenantId, auth.tenant.id)))
    .returning({ id: contacts.id, personaId: contacts.personaId });
  if (!updated) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ contact: updated });
});
