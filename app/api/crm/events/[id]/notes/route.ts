import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { raceEvents, eventNotes } from "@/db/schema";
import { withAuth } from "@/auth/api";

const noteSchema = z.object({ body: z.string().min(1).max(10_000) });

/** Write a note on an event. Mirrors app/api/crm/notes/route.ts, including
 * its tenant check: the event is re-selected under this tenant before the
 * note is written, so an id from another workspace cannot be annotated. */
export const POST = withAuth(async (req, auth, params) => {
  const parsed = noteSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const [event] = await db
    .select({ id: raceEvents.id })
    .from(raceEvents)
    .where(and(eq(raceEvents.id, params.id), eq(raceEvents.tenantId, auth.tenant.id)));
  if (!event) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const [note] = await db
    .insert(eventNotes)
    .values({
      tenantId: auth.tenant.id,
      eventId: event.id,
      userId: auth.user.id,
      body: parsed.data.body.trim(),
    })
    .returning();

  return NextResponse.json({ note });
});
