ALTER TABLE "templates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY templates_tenant ON "templates" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
ALTER TABLE "template_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY template_versions_tenant ON "template_versions" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
ALTER TABLE "email_messages" ADD CONSTRAINT "email_messages_template_version_fk" FOREIGN KEY ("organization_id","template_version_id") REFERENCES "template_versions"("organization_id","id");--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "templates" TO ddotmail_app, ddotmail_admin;--> statement-breakpoint
-- Versions are immutable: no UPDATE for anyone but the owner role.
GRANT SELECT, INSERT, DELETE ON "template_versions" TO ddotmail_app, ddotmail_admin;
