CREATE TABLE "personas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"pack_id" uuid,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"role_title" text,
	"lane_key" text,
	"tier" text DEFAULT 'primary' NOT NULL,
	"grouping" text,
	"goals" text,
	"challenges" text,
	"how_we_help" text,
	"profile" jsonb,
	"title_keywords" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "persona_id" uuid;--> statement-breakpoint
ALTER TABLE "personas" ADD CONSTRAINT "personas_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personas" ADD CONSTRAINT "personas_pack_id_industry_packs_id_fk" FOREIGN KEY ("pack_id") REFERENCES "public"."industry_packs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "personas_tenant_key_ux" ON "personas" USING btree ("tenant_id","key");--> statement-breakpoint
CREATE INDEX "personas_tenant_ix" ON "personas" USING btree ("tenant_id");