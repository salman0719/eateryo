ALTER TABLE "restaurant" ADD COLUMN "pickup_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "restaurant" ADD COLUMN "pickup_payment" text DEFAULT 'online' NOT NULL;--> statement-breakpoint
ALTER TABLE "restaurant" ADD COLUMN "pickup_estimate" text DEFAULT 'Ready in about 20 min' NOT NULL;