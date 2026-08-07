CREATE TABLE "integration_registry" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"system" text NOT NULL,
	"object" text NOT NULL,
	"direction" text NOT NULL,
	"auth_kind" text,
	"rate_limit" text,
	"owner" text,
	"status" text DEFAULT 'planned' NOT NULL,
	"last_test_at" timestamp with time zone,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "integration_registry" ADD CONSTRAINT "integration_registry_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "integration_registry_tenant_system_ux" ON "integration_registry" USING btree ("tenant_id","system");