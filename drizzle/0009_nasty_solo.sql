ALTER TABLE "schools" ADD COLUMN "disqualified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "schools" ADD COLUMN "disqualified_reason" text;--> statement-breakpoint
ALTER TABLE "schools" ADD COLUMN "disqualified_note" text;--> statement-breakpoint
ALTER TABLE "schools" ADD COLUMN "disqualified_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "schools" ADD CONSTRAINT "schools_disqualified_by_user_id_users_id_fk" FOREIGN KEY ("disqualified_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "schools_tenant_disqualified_ix" ON "schools" USING btree ("tenant_id","disqualified_at");