ALTER TABLE "schools" ADD COLUMN "opeid" text;--> statement-breakpoint
ALTER TABLE "schools" ADD COLUMN "is_branch" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "schools" ADD COLUMN "parent_school_id" uuid;