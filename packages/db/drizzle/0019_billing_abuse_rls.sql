ALTER TABLE "plans" ADD CONSTRAINT "plans_amounts_chk" CHECK ("monthly_price_minor" >= 0 AND "included_emails" >= 0);--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_status_chk" CHECK ("status" IN ('trialing','active','past_due','canceled','incomplete'));--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_status_chk" CHECK ("status" IN ('draft','open','paid','void','uncollectible'));--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_amount_chk" CHECK ("amount_minor" >= 0);--> statement-breakpoint
ALTER TABLE "abuse_flags" ADD CONSTRAINT "abuse_flags_kind_chk" CHECK ("kind" IN ('bounce_rate','complaint_rate','manual'));--> statement-breakpoint
ALTER TABLE "abuse_flags" ADD CONSTRAINT "abuse_flags_level_chk" CHECK ("level" IN ('warning','suspended'));--> statement-breakpoint
ALTER TABLE "abuse_flags" ADD CONSTRAINT "abuse_flags_state_chk" CHECK ("state" IN ('open','reviewed','dismissed'));--> statement-breakpoint
ALTER TABLE "subscriptions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY subscriptions_tenant ON "subscriptions" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
ALTER TABLE "invoices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY invoices_tenant ON "invoices" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
ALTER TABLE "abuse_flags" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT ON "plans" TO ddotmail_app;--> statement-breakpoint
GRANT SELECT ON "subscriptions", "invoices" TO ddotmail_app;--> statement-breakpoint
REVOKE ALL ON "plans", "subscriptions", "invoices", "abuse_flags" FROM ddotmail_admin;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "plans", "subscriptions" TO ddotmail_admin;--> statement-breakpoint
GRANT SELECT, INSERT ON "invoices" TO ddotmail_admin;--> statement-breakpoint
GRANT UPDATE ("status", "provider_invoice_id", "pdf_ref") ON "invoices" TO ddotmail_admin;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "abuse_flags" TO ddotmail_admin;--> statement-breakpoint
CREATE OR REPLACE FUNCTION organizations_guard_admin_columns() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user NOT IN ('ddotmail_admin', 'ddotmail_owner')
     AND (NEW.status IS DISTINCT FROM OLD.status
          OR NEW.suspended_at IS DISTINCT FROM OLD.suspended_at
          OR NEW.suspension_reason IS DISTINCT FROM OLD.suspension_reason
          OR NEW.warmup_exempt IS DISTINCT FROM OLD.warmup_exempt) THEN
    RAISE EXCEPTION 'only the platform may change suspension or warm-up settings' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER organizations_guard_admin_columns BEFORE UPDATE ON "organizations" FOR EACH ROW EXECUTE FUNCTION organizations_guard_admin_columns();--> statement-breakpoint
INSERT INTO "plans" ("id", "code", "name", "monthly_price_minor", "currency", "included_emails", "limits") VALUES
  (gen_random_uuid(), 'free', 'Free', 0, 'USD', 3000, '{"daily_emails": 100}'),
  (gen_random_uuid(), 'pro', 'Pro (placeholder price)', 2000, 'USD', 50000, '{}'),
  (gen_random_uuid(), 'scale', 'Scale (placeholder price)', 9000, 'USD', 200000, '{}')
ON CONFLICT ("code") DO NOTHING;
