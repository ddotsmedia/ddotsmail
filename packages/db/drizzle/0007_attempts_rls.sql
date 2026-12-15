ALTER TABLE "provider_attempts" ADD CONSTRAINT "provider_attempts_outcome_chk" CHECK ("outcome" IS NULL OR "outcome" IN ('ok','transient','permanent','timeout','circuit_open'));--> statement-breakpoint
ALTER TABLE "provider_attempts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY provider_attempts_tenant ON "provider_attempts" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "provider_attempts" TO ddotmail_app, ddotmail_admin;
