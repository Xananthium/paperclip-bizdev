CREATE TABLE "deal_collections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"deal_id" uuid NOT NULL,
	"amount_cents" integer NOT NULL,
	"excluded_tax_cents" integer DEFAULT 0 NOT NULL,
	"excluded_shipping_cents" integer DEFAULT 0 NOT NULL,
	"excluded_passthrough_cents" integer DEFAULT 0 NOT NULL,
	"collected_at" date NOT NULL,
	"method" text,
	"reference" text,
	"commission_rate_snapshot_bps" integer,
	"commission_paid_cents" integer DEFAULT 0 NOT NULL,
	"commission_paid_at" date,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deal_stage_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"deal_id" uuid NOT NULL,
	"from_stage" text,
	"to_stage" text NOT NULL,
	"changed_by_user_id" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"school_id" uuid NOT NULL,
	"lead_id" uuid,
	"owner_user_id" uuid,
	"name" text NOT NULL,
	"stage" text DEFAULT 'target' NOT NULL,
	"deal_value_cents" integer DEFAULT 0 NOT NULL,
	"amount_confidence" text DEFAULT 'estimated',
	"expected_close_date" date,
	"won_at" timestamp with time zone,
	"lost_at" timestamp with time zone,
	"loss_reason" text,
	"source" text,
	"primary_contact_id" uuid,
	"next_step" text,
	"next_step_due_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "protected_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"school_id" uuid NOT NULL,
	"protected_by_user_id" uuid NOT NULL,
	"status" text DEFAULT 'pending_review' NOT NULL,
	"registered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"review_due_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by_user_id" uuid,
	"reject_reason" text,
	"last_activity_at" timestamp with time zone,
	"protection_expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "score_feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"verdict" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "score_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"score" integer,
	"tier" text,
	"eligible" boolean,
	"score_version" text,
	"breakdown" jsonb,
	"calculated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "score_version" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "score_tier" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "eligible" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "deal_collections" ADD CONSTRAINT "deal_collections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_collections" ADD CONSTRAINT "deal_collections_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_stage_history" ADD CONSTRAINT "deal_stage_history_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_stage_history" ADD CONSTRAINT "deal_stage_history_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_stage_history" ADD CONSTRAINT "deal_stage_history_changed_by_user_id_users_id_fk" FOREIGN KEY ("changed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_primary_contact_id_contacts_id_fk" FOREIGN KEY ("primary_contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "protected_accounts" ADD CONSTRAINT "protected_accounts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "protected_accounts" ADD CONSTRAINT "protected_accounts_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "protected_accounts" ADD CONSTRAINT "protected_accounts_protected_by_user_id_users_id_fk" FOREIGN KEY ("protected_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "protected_accounts" ADD CONSTRAINT "protected_accounts_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_feedback" ADD CONSTRAINT "score_feedback_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_feedback" ADD CONSTRAINT "score_feedback_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_feedback" ADD CONSTRAINT "score_feedback_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_snapshots" ADD CONSTRAINT "score_snapshots_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_snapshots" ADD CONSTRAINT "score_snapshots_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deal_collections_tenant_deal_ix" ON "deal_collections" USING btree ("tenant_id","deal_id");--> statement-breakpoint
CREATE INDEX "deal_collections_deal_collected_ix" ON "deal_collections" USING btree ("deal_id","collected_at");--> statement-breakpoint
CREATE INDEX "deal_stage_history_deal_created_ix" ON "deal_stage_history" USING btree ("deal_id","created_at");--> statement-breakpoint
CREATE INDEX "deals_tenant_ix" ON "deals" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "deals_tenant_stage_ix" ON "deals" USING btree ("tenant_id","stage");--> statement-breakpoint
CREATE INDEX "deals_owner_ix" ON "deals" USING btree ("owner_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "protected_accounts_tenant_school_active_ux" ON "protected_accounts" USING btree ("tenant_id","school_id") WHERE "protected_accounts"."status" in ('pending_review','accepted');--> statement-breakpoint
CREATE INDEX "protected_accounts_tenant_review_due_ix" ON "protected_accounts" USING btree ("tenant_id","review_due_at");--> statement-breakpoint
CREATE INDEX "protected_accounts_tenant_expires_ix" ON "protected_accounts" USING btree ("tenant_id","protection_expires_at");--> statement-breakpoint
CREATE INDEX "score_feedback_lead_ix" ON "score_feedback" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "score_snapshots_lead_calculated_ix" ON "score_snapshots" USING btree ("lead_id","calculated_at");