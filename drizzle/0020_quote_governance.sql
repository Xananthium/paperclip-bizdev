ALTER TABLE "deals" ADD COLUMN "quote_price_card_version" integer;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "quote_boundaries" jsonb;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "quote_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "quote_approved_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "quote_approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "fit_evidence" jsonb;