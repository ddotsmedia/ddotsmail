ALTER TABLE "suppressions" ADD CONSTRAINT "suppressions_reason_chk" CHECK ("reason" IN ('hard_bounce','complaint','manual','unsubscribe'));--> statement-breakpoint
ALTER TABLE "suppressions" ADD CONSTRAINT "suppressions_stream_chk" CHECK ("stream" IN ('all','transactional','marketing'));--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_status_chk" CHECK ("status" IN ('active','disabled'));--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_state_chk" CHECK ("state" IN ('pending','delivered','failed'));--> statement-breakpoint
CREATE UNIQUE INDEX "email_events_provider_uq" ON "email_events" ("provider", "provider_event_id") WHERE "provider_event_id" IS NOT NULL;--> statement-breakpoint

ALTER TABLE "suppressions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY suppressions_tenant ON "suppressions" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY webhook_endpoints_tenant ON "webhook_endpoints" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY webhook_deliveries_tenant ON "webhook_deliveries" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON "suppressions", "webhook_endpoints", "webhook_deliveries" TO ddotmail_app, ddotmail_admin;--> statement-breakpoint

-- Provider webhooks identify a message only by the provider's id, before any tenant is known.
CREATE FUNCTION recipient_lookup_by_provider(p_provider_message_id text)
RETURNS TABLE (recipient_id uuid, organization_id uuid, message_id uuid, address text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT r.id, r.organization_id, r.message_id, r.address
  FROM email_recipients r WHERE r.provider_message_id = p_provider_message_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION recipient_lookup_by_provider(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION recipient_lookup_by_provider(text) TO ddotmail_app, ddotmail_admin;
