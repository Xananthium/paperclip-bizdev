import {
  pgTable,
  uuid,
  text,
  timestamp,
  date,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { tenants, users } from "./core";

/** Where an event opportunity stands. Deliberately its own small pipeline —
 * events are booked (a date is won), not "closed" like a school deal. */
export type RaceEventStatus = "prospect" | "contacted" | "quoted" | "booked" | "passed";

export const RACE_EVENT_STATUSES: RaceEventStatus[] = [
  "prospect",
  "contacted",
  "quoted",
  "booked",
  "passed",
];

/** Real-world racing events (track days, races, car shows, league finals)
 * that might want the simulator on-site — the "live activation" motion.
 * Manually tracked: JC enters events he finds or hears about; no feed
 * writes here. */
export const raceEvents = pgTable(
  "race_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    name: text("name").notNull(),
    eventDate: date("event_date").notNull(),
    /** Multi-day events; NULL = single-day. */
    endDate: date("end_date"),
    venue: text("venue"),
    city: text("city"),
    state: text("state"),
    url: text("url"),
    organizer: text("organizer"),
    contactName: text("contact_name"),
    contactEmail: text("contact_email"),
    contactPhone: text("contact_phone"),
    status: text("status", {
      enum: ["prospect", "contacted", "quoted", "booked", "passed"],
    })
      .notNull()
      .default("prospect"),
    /** "manual" = entered by a person; a feed slug (e.g. "cil:College Cup")
     * = auto-suggested by the daily sweep. Suggested rows are ordinary rows
     * — same pipeline, same editing — just badged in the UI. */
    source: text("source").notNull().default("manual"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("race_events_tenant_date_ix").on(t.tenantId, t.eventDate),
    // The same event entered twice must not create a second row.
    uniqueIndex("race_events_tenant_name_date_ux").on(t.tenantId, t.name, t.eventDate),
  ],
);

/** Notes a person writes on an event.
 *
 * A separate table from `notes` (in schools.ts) rather than widening it:
 * that one's `leadId` is NOT NULL and its lead→school chain is required, so
 * making it polymorphic would touch the lead payload, the purge scripts and
 * every existing reader for no benefit here. Two small tables beat one
 * table with a nullable owner and an unenforced "exactly one of" rule.
 *
 * `race_events.notes` stays as it is — that column holds machine-written
 * provenance from the feed sweep (including the sponsor line), which is a
 * different thing from what a person types. */
export const eventNotes = pgTable(
  "event_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    eventId: uuid("event_id").notNull().references(() => raceEvents.id),
    userId: uuid("user_id").references(() => users.id),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("event_notes_event_ix").on(t.eventId, t.createdAt)],
);
