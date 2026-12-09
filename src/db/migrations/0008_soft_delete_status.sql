CREATE TYPE "public"."user_status" AS ENUM('ACTIVE', 'BLOCKED', 'DELETED');--> statement-breakpoint
ALTER TYPE "public"."invoice_status" ADD VALUE 'DELETED';--> statement-breakpoint
ALTER TYPE "public"."organization_status" ADD VALUE 'DELETED';--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "status" "user_status" DEFAULT 'ACTIVE' NOT NULL;--> statement-breakpoint
-- Les comptes désactivés deviennent BLOCKED
UPDATE "user" SET "status" = 'BLOCKED' WHERE "is_active" = false;
