ALTER TABLE "smtp_credentials" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY smtp_credentials_tenant ON "smtp_credentials" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "smtp_credentials" TO ddotmail_app, ddotmail_admin;--> statement-breakpoint
-- The gateway authenticates a login before any tenant is known.
CREATE FUNCTION smtp_credential_lookup(p_username text)
RETURNS TABLE (id uuid, organization_id uuid, project_id uuid, environment_id uuid, password_hash bytea, expires_at timestamptz, revoked_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id, c.organization_id, c.project_id, c.environment_id, c.password_hash, c.expires_at, c.revoked_at
  FROM smtp_credentials c WHERE c.username = p_username
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION smtp_credential_lookup(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION smtp_credential_lookup(text) TO ddotmail_app, ddotmail_admin;
