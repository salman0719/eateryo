ALTER TABLE "order" ADD COLUMN "kind" text DEFAULT 'dine_in' NOT NULL;--> statement-breakpoint
ALTER TABLE "order" ADD COLUMN "diner_name" text;--> statement-breakpoint
ALTER TABLE "order" ADD COLUMN "pickup_phone" text;--> statement-breakpoint
ALTER TABLE "order" ADD COLUMN "pickup_email" text;