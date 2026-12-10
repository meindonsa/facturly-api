CREATE TYPE "public"."mfa_method" AS ENUM('EMAIL', 'AUTHENTICATOR');--> statement-breakpoint
CREATE TABLE "platform_setting" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"maintenance_webapp" boolean DEFAULT false NOT NULL,
	"maintenance_webapp_since" timestamp with time zone,
	"maintenance_mobile" boolean DEFAULT false NOT NULL,
	"maintenance_mobile_since" timestamp with time zone,
	"mfa_enabled" boolean DEFAULT false NOT NULL,
	"mfa_email_allowed" boolean DEFAULT true NOT NULL,
	"mfa_authenticator_allowed" boolean DEFAULT true NOT NULL,
	"mfa_default_method" "mfa_method" DEFAULT 'EMAIL' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "platform_setting_single_row" CHECK ("platform_setting"."id" = 1),
	CONSTRAINT "platform_setting_one_mfa_method" CHECK ("platform_setting"."mfa_email_allowed" OR "platform_setting"."mfa_authenticator_allowed")
);
--> statement-breakpoint
CREATE TABLE "mfa_challenge" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"method" "mfa_method" NOT NULL,
	"code_hash" varchar(255),
	"attempts" smallint DEFAULT 0 NOT NULL,
	"user_agent" varchar(500),
	"ip_address" varchar(45),
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "mfa_method" "mfa_method";--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "totp_secret" varchar(128);--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "totp_pending_secret" varchar(128);--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "totp_confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "platform_setting" ADD CONSTRAINT "platform_setting_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mfa_challenge" ADD CONSTRAINT "mfa_challenge_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
INSERT INTO "platform_setting" ("id") VALUES (1) ON CONFLICT DO NOTHING;