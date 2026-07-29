-- Sponsors: the join between a race event and the company backing it.
--
-- The sponsor account itself is an ordinary `schools` row with
-- type = 'company'. `schools.type` is a drizzle-side enum stored as plain
-- text, so widening it needs no DDL here.
CREATE TABLE IF NOT EXISTS "event_sponsors" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "event_id" uuid NOT NULL REFERENCES "race_events"("id"),
  "school_id" uuid NOT NULL,
  "tier" text,
  "via" text DEFAULT 'manual' NOT NULL,
  "source_url" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "event_sponsors_event_ix" ON "event_sponsors" ("event_id");
CREATE INDEX IF NOT EXISTS "event_sponsors_school_ix" ON "event_sponsors" ("school_id");
CREATE UNIQUE INDEX IF NOT EXISTS "event_sponsors_event_school_ux"
  ON "event_sponsors" ("event_id", "school_id");
