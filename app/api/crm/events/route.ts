import { NextResponse } from "next/server";
import { and, asc, eq, ilike, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { raceEvents, RACE_EVENT_STATUSES } from "@/db/schema";
import { withAuth } from "@/auth/api";

const STATUS_VALUES = ["prospect", "contacted", "quoted", "booked", "passed"] as const;

function isValidDateString(value: string): boolean {
  return !Number.isNaN(Date.parse(value));
}

const createRaceEventSchema = z.object({
  name: z.string().min(2).max(200),
  eventDate: z.string().refine(isValidDateString, "invalid date"),
  endDate: z.string().refine(isValidDateString, "invalid date").optional(),
  venue: z.string().max(200).optional(),
  city: z.string().max(120).optional(),
  state: z.string().max(40).optional(),
  url: z.string().url().max(500).optional(),
  organizer: z.string().max(200).optional(),
  contactName: z.string().max(200).optional(),
  contactEmail: z.string().email().max(320).optional(),
  contactPhone: z.string().max(40).optional(),
  status: z.enum(STATUS_VALUES).optional().default("prospect"),
  notes: z.string().max(5000).optional(),
});

export const GET = withAuth(async (req, auth) => {
  const url = new URL(req.url);
  const status = url.searchParams.get("status");
  const q = url.searchParams.get("q");

  const conditions = [eq(raceEvents.tenantId, auth.tenant.id)];
  if (status && (RACE_EVENT_STATUSES as string[]).includes(status)) {
    conditions.push(eq(raceEvents.status, status as (typeof STATUS_VALUES)[number]));
  }
  if (q) {
    const like = `%${q}%`;
    const searchCondition = or(
      ilike(raceEvents.name, like),
      ilike(raceEvents.venue, like),
      ilike(raceEvents.organizer, like),
    );
    if (searchCondition) conditions.push(searchCondition);
  }

  const rows = await db
    .select()
    .from(raceEvents)
    .where(and(...conditions))
    .orderBy(asc(raceEvents.eventDate))
    .limit(500);

  return NextResponse.json({ events: rows });
});

export const POST = withAuth(async (req, auth) => {
  const parsed = createRaceEventSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const body = parsed.data;

  try {
    const [event] = await db
      .insert(raceEvents)
      .values({
        tenantId: auth.tenant.id,
        name: body.name,
        eventDate: body.eventDate,
        endDate: body.endDate,
        venue: body.venue,
        city: body.city,
        state: body.state,
        url: body.url,
        organizer: body.organizer,
        contactName: body.contactName,
        contactEmail: body.contactEmail,
        contactPhone: body.contactPhone,
        status: body.status,
        notes: body.notes,
      })
      .returning();
    return NextResponse.json({ event });
  } catch (err) {
    // race_events_tenant_name_date_ux — same event entered twice.
    if (err instanceof Error && "code" in err && (err as { code?: string }).code === "23505") {
      return NextResponse.json({ error: "duplicate_event" }, { status: 409 });
    }
    throw err;
  }
});
