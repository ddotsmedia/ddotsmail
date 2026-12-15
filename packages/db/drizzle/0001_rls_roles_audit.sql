-- Roles (ddotmail_owner, ddotmail_app, ddotmail_admin) are created outside migrations (cluster-wide).
-- Migrations run as the owner role; the app connects as ddotmail_app (no BYPASSRLS, not owner).

-- Constraints
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_role_chk" CHECK ("role" IN ('owner','admin','developer','viewer','billing'));--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_role_chk" CHECK ("role" IN ('admin','developer','viewer','billing'));--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_status_chk" CHECK ("status" IN ('active','suspended'));--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_type_chk" CHECK ("actor_type" IN ('user','api_key','system','admin'));--> statement-breakpoint

-- Tenant context helpers (NULL when unset => policies match nothing: deny by default)
CREATE FUNCTION app_org_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.org_id', true), '')::uuid $$;--> statement-breakpoint
CREATE FUNCTION app_user_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;--> statement-breakpoint

-- RLS
ALTER TABLE "memberships" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY memberships_tenant ON "memberships"
  USING ("organization_id" = app_org_id() OR "user_id" = app_user_id())
  WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
ALTER TABLE "organizations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY organizations_tenant ON "organizations"
  USING ("id" = app_org_id() OR "id" IN (SELECT "organization_id" FROM "memberships" WHERE "user_id" = app_user_id()))
  WITH CHECK ("id" = app_org_id());--> statement-breakpoint
ALTER TABLE "invitations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY invitations_tenant ON "invitations" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
ALTER TABLE "projects" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY projects_tenant ON "projects" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
ALTER TABLE "environments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY environments_tenant ON "environments" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
ALTER TABLE "api_keys" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY api_keys_tenant ON "api_keys" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY audit_logs_tenant ON "audit_logs" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint

-- Audit log is append-only: privileges + trigger (the trigger also stops the owner)
CREATE FUNCTION audit_logs_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit_logs is append-only' USING ERRCODE = 'insufficient_privilege'; END $$;--> statement-breakpoint
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE OR DELETE ON "audit_logs" FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();--> statement-breakpoint
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON "audit_logs" FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_immutable();--> statement-breakpoint

-- The last owner of an organization cannot be removed or demoted
CREATE FUNCTION memberships_keep_owner() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF OLD.role = 'owner' AND (TG_OP = 'DELETE' OR NEW.role <> 'owner')
     AND EXISTS (SELECT 1 FROM organizations WHERE id = OLD.organization_id)
     AND NOT EXISTS (SELECT 1 FROM memberships WHERE organization_id = OLD.organization_id AND role = 'owner' AND id <> OLD.id) THEN
    RAISE EXCEPTION 'cannot remove the last owner of an organization' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER memberships_keep_owner BEFORE UPDATE OR DELETE ON "memberships" FOR EACH ROW EXECUTE FUNCTION memberships_keep_owner();--> statement-breakpoint

-- Privileges
GRANT USAGE ON SCHEMA public TO ddotmail_app, ddotmail_admin;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_org_id(), app_user_id() TO ddotmail_app, ddotmail_admin;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "users", "auth_sessions", "auth_accounts", "auth_verifications", "auth_two_factor" TO ddotmail_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "organizations", "memberships", "invitations", "projects", "environments", "api_keys" TO ddotmail_app;--> statement-breakpoint
GRANT SELECT, INSERT ON "audit_logs" TO ddotmail_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ddotmail_admin;--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON "audit_logs" FROM ddotmail_admin;
