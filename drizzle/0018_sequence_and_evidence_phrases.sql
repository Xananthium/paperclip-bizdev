ALTER TABLE "signal_defs" ADD COLUMN "bucket" text;--> statement-breakpoint
ALTER TABLE "signal_defs" ADD COLUMN "half_life_days" integer;--> statement-breakpoint
ALTER TABLE "signal_defs" ADD COLUMN "readiness" text;--> statement-breakpoint
ALTER TABLE "signal_defs" ADD COLUMN "evidence_phrase" text;--> statement-breakpoint
ALTER TABLE "signal_defs" ADD COLUMN "evidence_phrases" jsonb;--> statement-breakpoint
ALTER TABLE "emails" ADD COLUMN "sequence_step" integer DEFAULT 1 NOT NULL;