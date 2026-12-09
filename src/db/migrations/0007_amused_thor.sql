ALTER TABLE "user" DROP CONSTRAINT "user_role_organization_check";--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "role" SET DATA TYPE text;--> statement-breakpoint
-- Les anciens USER deviennent OWNER de leur organisation
UPDATE "user" SET "role" = 'OWNER' WHERE "role" = 'USER';--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "role" SET DEFAULT 'COLLABORATOR'::text;--> statement-breakpoint
DROP TYPE "public"."user_role";--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('ADMIN', 'OWNER', 'COLLABORATOR');--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "role" SET DEFAULT 'COLLABORATOR'::"public"."user_role";--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "role" SET DATA TYPE "public"."user_role" USING "role"::"public"."user_role";--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_role_organization_check" CHECK ((role = 'ADMIN' AND organization_id IS NULL) OR (role IN ('OWNER', 'COLLABORATOR') AND organization_id IS NOT NULL));