CREATE TABLE "evaluated_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"nces_id" text,
	"name_key" text NOT NULL,
	"raw_name" text NOT NULL,
	"state" text NOT NULL,
	"verdict" text DEFAULT 'pending' NOT NULL,
	"reason" text,
	"source_engine" text NOT NULL,
	"recheck_after" timestamp with time zone,
	"evaluated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "evaluated_sources" ADD CONSTRAINT "evaluated_sources_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "evaluated_sources_tenant_namekey_state_ux" ON "evaluated_sources" USING btree ("tenant_id","name_key","state");--> statement-breakpoint
CREATE UNIQUE INDEX "evaluated_sources_tenant_nces_ux" ON "evaluated_sources" USING btree ("tenant_id","nces_id") WHERE "evaluated_sources"."nces_id" is not null;--> statement-breakpoint
CREATE INDEX "evaluated_sources_tenant_recheck_ix" ON "evaluated_sources" USING btree ("tenant_id","recheck_after");