-- API-key authentication must find a key before any tenant is known, so lookup goes through
-- a narrow SECURITY DEFINER function instead of giving the app role cross-tenant table access.
CREATE FUNCTION api_key_lookup(p_prefix text)
RETURNS TABLE (id uuid, organization_id uuid, project_id uuid, environment_id uuid, key_hash bytea, scopes text[], expires_at timestamptz, revoked_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT k.id, k.organization_id, k.project_id, k.environment_id, k.key_hash, k.scopes, k.expires_at, k.revoked_at
  FROM api_keys k WHERE k.prefix = p_prefix
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION api_key_lookup(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION api_key_lookup(text) TO ddotmail_app, ddotmail_admin;
