-- REACH drafting layer: the AI call meter and draft provenance on emails.
--
-- NOTE: drizzle-kit also re-emitted `event_sponsors` and `pages.json_ld`
-- here because 0013/0014 were hand-authored without meta snapshots; those
-- objects already exist in every live database, so they are stripped from
-- this file (the 0015 snapshot now covers them, ending the drift). Guards
-- are IF NOT EXISTS for the same reason.
CREATE TABLE IF NOT EXISTS "ai_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
	"day" text NOT NULL,
	"requests" integer DEFAULT 0 NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN IF NOT EXISTS "json_ld" jsonb;--> statement-breakpoint
ALTER TABLE "emails" ADD COLUMN IF NOT EXISTS "draft_source" text DEFAULT 'template' NOT NULL;--> statement-breakpoint
ALTER TABLE "emails" ADD COLUMN IF NOT EXISTS "reach_meta" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_usage_tenant_day_ux" ON "ai_usage" USING btree ("tenant_id","day");
