-- Platform admin panel: settings table (admin role only), guarded admin columns on users and organizations.
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_plan_override_fk" FOREIGN KEY ("plan_override_id") REFERENCES "plans"("id");--> statement-breakpoint
ALTER TABLE "platform_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON "platform_settings" FROM ddotmail_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "platform_settings" TO ddotmail_admin;--> statement-breakpoint
CREATE OR REPLACE FUNCTION organizations_guard_admin_columns() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user NOT IN ('ddotmail_admin', 'ddotmail_owner')
     AND (NEW.status IS DISTINCT FROM OLD.status
          OR NEW.suspended_at IS DISTINCT FROM OLD.suspended_at
          OR NEW.suspension_reason IS DISTINCT FROM OLD.suspension_reason
          OR NEW.warmup_exempt IS DISTINCT FROM OLD.warmup_exempt
          OR NEW.plan_override_id IS DISTINCT FROM OLD.plan_override_id
          OR NEW.limit_overrides IS DISTINCT FROM OLD.limit_overrides
          OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at) THEN
    RAISE EXCEPTION 'only the platform may change suspension, limits or deletion' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION users_guard_admin_columns() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user NOT IN ('ddotmail_admin', 'ddotmail_owner')
     AND ((TG_OP = 'INSERT' AND (NEW.is_platform_admin OR NEW.disabled_at IS NOT NULL))
          OR (TG_OP = 'UPDATE' AND (NEW.is_platform_admin IS DISTINCT FROM OLD.is_platform_admin
              OR NEW.disabled_at IS DISTINCT FROM OLD.disabled_at
              OR NEW.disabled_reason IS DISTINCT FROM OLD.disabled_reason))) THEN
    RAISE EXCEPTION 'only the platform may change admin or disabled flags' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER users_guard_admin_columns BEFORE INSERT OR UPDATE ON "users" FOR EACH ROW EXECUTE FUNCTION users_guard_admin_columns();
