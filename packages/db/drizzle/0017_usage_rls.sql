ALTER TABLE "usage_records" ADD CONSTRAINT "usage_records_metric_chk" CHECK ("metric" IN ('queued','sent','delivered','bounced','complained','failed','suppressed'));--> statement-breakpoint
ALTER TABLE "usage_records" ADD CONSTRAINT "usage_records_quantity_chk" CHECK ("quantity" >= 0);--> statement-breakpoint
ALTER TABLE "usage_records" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY usage_records_tenant ON "usage_records" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
GRANT SELECT ON "usage_records" TO ddotmail_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "usage_records" TO ddotmail_admin;
