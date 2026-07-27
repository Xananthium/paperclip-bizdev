CREATE TABLE "race_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"event_date" date NOT NULL,
	"end_date" date,
	"venue" text,
	"city" text,
	"state" text,
	"url" text,
	"organizer" text,
	"contact_name" text,
	"contact_email" text,
	"contact_phone" text,
	"status" text DEFAULT 'prospect' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "race_events" ADD CONSTRAINT "race_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "race_events_tenant_date_ix" ON "race_events" USING btree ("tenant_id","event_date");--> statement-breakpoint
CREATE UNIQUE INDEX "race_events_tenant_name_date_ux" ON "race_events" USING btree ("tenant_id","name","event_date");