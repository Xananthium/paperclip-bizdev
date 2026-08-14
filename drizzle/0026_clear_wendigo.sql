CREATE TABLE "insights_email_daily" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"day" text NOT NULL,
	"timezone" text NOT NULL,
	"sends" integer DEFAULT 0 NOT NULL,
	"first_touches" integer DEFAULT 0 NOT NULL,
	"unique_contacts" integer DEFAULT 0 NOT NULL,
	"unique_accounts" integer DEFAULT 0 NOT NULL,
	"opens" integer DEFAULT 0 NOT NULL,
	"replies" integer DEFAULT 0 NOT NULL,
	"positive_replies" integer DEFAULT 0 NOT NULL,
	"opt_outs" integer DEFAULT 0 NOT NULL,
	"bounces" integer DEFAULT 0 NOT NULL,
	"suppression_adds" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "insights_funnel_daily" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"day" text NOT NULL,
	"timezone" text NOT NULL,
	"lead_count" integer DEFAULT 0 NOT NULL,
	"qualified_leads" integer DEFAULT 0 NOT NULL,
	"eligible_leads" integer DEFAULT 0 NOT NULL,
	"avg_score" numeric(8, 2),
	"active_accounts" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "insights_pipeline_daily" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"day" text NOT NULL,
	"timezone" text NOT NULL,
	"stage" text NOT NULL,
	"open_count" integer DEFAULT 0 NOT NULL,
	"open_value_cents" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "insights_email_daily" ADD CONSTRAINT "insights_email_daily_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insights_funnel_daily" ADD CONSTRAINT "insights_funnel_daily_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insights_pipeline_daily" ADD CONSTRAINT "insights_pipeline_daily_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "insights_email_daily_tenant_day_ux" ON "insights_email_daily" USING btree ("tenant_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "insights_funnel_daily_tenant_day_ux" ON "insights_funnel_daily" USING btree ("tenant_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "insights_pipeline_daily_tenant_day_stage_ux" ON "insights_pipeline_daily" USING btree ("tenant_id","day","stage");