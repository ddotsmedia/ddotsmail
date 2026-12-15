CREATE TABLE "provider_attempts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"recipient_id" uuid NOT NULL,
	"attempt_no" integer NOT NULL,
	"provider" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"outcome" text,
	"http_status" integer,
	"provider_error_code" text,
	"provider_message_id" text,
	CONSTRAINT "provider_attempts_recipient_attempt_uq" UNIQUE("recipient_id","attempt_no")
);
--> statement-breakpoint
ALTER TABLE "email_recipients" ADD COLUMN "first_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "email_recipients" ADD COLUMN "claimed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "provider_attempts" ADD CONSTRAINT "provider_attempts_org_recipient_fk" FOREIGN KEY ("organization_id","recipient_id") REFERENCES "public"."email_recipients"("organization_id","id") ON DELETE cascade ON UPDATE no action;