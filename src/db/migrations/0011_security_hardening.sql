ALTER TABLE "refresh_token" ADD COLUMN "previous_token_hash" varchar(255);--> statement-breakpoint
ALTER TABLE "refresh_token" ADD COLUMN "rotated_at" timestamp with time zone;--> statement-breakpoint
-- Emails en minuscules (« A@x.com » et « a@x.com » sont le même compte). Si deux comptes ne diffèrent
-- que par la casse, on les laisse tels quels : la recherche par email ignore déjà la casse.
UPDATE "user" u SET "email" = lower(u."email")
WHERE u."email" <> lower(u."email")
  AND NOT EXISTS (SELECT 1 FROM "user" v WHERE v."id" <> u."id" AND lower(v."email") = lower(u."email"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_email_lower_idx" ON "user" (lower("email"));
