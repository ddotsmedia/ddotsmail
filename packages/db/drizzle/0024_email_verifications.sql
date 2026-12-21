CREATE TABLE "email_verification_sends" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"environment_id" uuid NOT NULL,
	"verification_id" uuid NOT NULL,
	"api_key_id" uuid,
	"address" text NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_verifications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"environment_id" uuid NOT NULL,
	"address" text NOT NULL,
	"from_address" text NOT NULL,
	"app_name" text NOT NULL,
	"link_url" text,
	"code_hash" "bytea" NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ttl_seconds" integer NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"send_count" integer DEFAULT 0 NOT NULL,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_verifications_org_id_uq" UNIQUE("organization_id","id")
);
--> statement-breakpoint
ALTER TABLE "email_verification_sends" ADD CONSTRAINT "email_verification_sends_verification_fk" FOREIGN KEY ("organization_id","verification_id") REFERENCES "public"."email_verifications"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_verifications" ADD CONSTRAINT "email_verifications_org_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."projects"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "email_verification_sends_addr_idx" ON "email_verification_sends" USING btree ("project_id","address","sent_at");--> statement-breakpoint
CREATE INDEX "email_verification_sends_key_idx" ON "email_verification_sends" USING btree ("api_key_id","sent_at");--> statement-breakpoint
CREATE INDEX "email_verifications_project_address_idx" ON "email_verifications" USING btree ("project_id","address");--> statement-breakpoint
ALTER TABLE "email_verifications" ADD CONSTRAINT "email_verifications_attempts_chk" CHECK ("attempts" >= 0 AND "max_attempts" BETWEEN 1 AND 10 AND "send_count" >= 0);--> statement-breakpoint
ALTER TABLE "email_verifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY email_verifications_tenant ON "email_verifications" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
ALTER TABLE "email_verification_sends" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY email_verification_sends_tenant ON "email_verification_sends" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "email_verifications" TO ddotmail_app, ddotmail_admin;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "email_verification_sends" TO ddotmail_app, ddotmail_admin;
