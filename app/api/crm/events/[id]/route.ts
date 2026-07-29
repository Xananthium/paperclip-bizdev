import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { raceEvents, eventNotes, users } from "@/db/schema";
import { withAuth } from "@/auth/api";

const STATUS_VALUES = ["prospect", "contacted", "quoted", "booked", "passed"] as const;

function isValidDateString(value: string): boolean {
  return !Number.isNaN(Date.parse(value));
}

const patchRaceEventSchema = z.object({
  status: z.enum(STATUS_VALUES).optional(),
  name: z.string().min(2).max(200).optional(),
  eventDate: z.string().refine(isValidDateString, "invalid date").optional(),
  endDate: z.string().refine(isValidDateString, "invalid date").nullable().optional(),
  venue: z.string().max(200).nullable().optional(),
  city: z.string().max(120).nullable().optional(),
  state: z.string().max(40).nullable().optional(),
  url: z.string().url().max(500).nullable().optional(),
  organizer: z.string().max(200).nullable().optional(),
  contactName: z.string().max(200).nullable().optional(),
  contactEmail: z.string().email().max(320).nullable().optional(),
  contactPhone: z.string().max(40).nullable().optional(),
  notes: z.string().max(5000).nullable().optional(),
});

/** The event plus everything written about it. The detail page needs one
 * round trip, and until now this route had no GET at all. */
export const GET = withAuth(async (_req, auth, params) => {
  const [event] = await db
    .select()
    .from(raceEvents)
    .where(and(eq(raceEvents.id, params.id), eq(raceEvents.tenantId, auth.tenant.id)));
  if (!event) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const noteRows = await db
    .select({
      id: eventNotes.id,
      body: eventNotes.body,
      createdAt: eventNotes.createdAt,
      author: users.email,
    })
    .from(eventNotes)
    .leftJoin(users, eq(eventNotes.userId, users.id))
    .where(eq(eventNotes.eventId, event.id))
    .orderBy(desc(eventNotes.createdAt));

  return NextResponse.json({ event, notes: noteRows });
});

export const PATCH = withAuth(async (req, auth, params) => {
  const parsed = patchRaceEventSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const fields = parsed.data;
  if (Object.keys(fields).length === 0) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const [event] = await db
    .update(raceEvents)
    .set({ ...fields, updatedAt: new Date() })
    .where(and(eq(raceEvents.id, params.id), eq(raceEvents.tenantId, auth.tenant.id)))
    .returning();

  if (!event) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ event });
});
