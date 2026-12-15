ALTER TABLE "domains" ADD CONSTRAINT "domains_status_chk" CHECK ("status" IN ('pending','verified','failed','suspended'));--> statement-breakpoint
ALTER TABLE "domain_dns_records" ADD CONSTRAINT "domain_dns_records_status_chk" CHECK ("status" IN ('pending','ok','mismatch','missing'));--> statement-breakpoint
ALTER TABLE "domain_dns_records" ADD CONSTRAINT "domain_dns_records_purpose_chk" CHECK ("purpose" IN ('ownership','spf','dkim','dmarc'));--> statement-breakpoint
ALTER TABLE "domains" ADD CONSTRAINT "domains_name_chk" CHECK ("name" = lower("name") AND "name" ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$');--> statement-breakpoint
ALTER TABLE "domains" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY domains_tenant ON "domains" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
ALTER TABLE "domain_dns_records" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY domain_dns_records_tenant ON "domain_dns_records" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "domains", "domain_dns_records" TO ddotmail_app, ddotmail_admin;
