ALTER TABLE "email_messages" ADD CONSTRAINT "email_messages_stream_chk" CHECK ("stream" IN ('transactional','marketing'));--> statement-breakpoint
ALTER TABLE "email_messages" ADD CONSTRAINT "email_messages_status_chk" CHECK ("status" IN ('accepted','processing','completed','failed','canceled'));--> statement-breakpoint
ALTER TABLE "email_recipients" ADD CONSTRAINT "email_recipients_type_chk" CHECK ("type" IN ('to','cc','bcc'));--> statement-breakpoint
ALTER TABLE "email_recipients" ADD CONSTRAINT "email_recipients_state_chk" CHECK ("state" IN ('queued','sending','sent','delivered','bounced','complained','suppressed','failed','deferred'));--> statement-breakpoint
ALTER TABLE "email_events" ADD CONSTRAINT "email_events_type_chk" CHECK ("type" IN ('queued','sent','delivered','deferred','bounced','complained','opened','clicked','suppressed','failed'));--> statement-breakpoint

ALTER TABLE "idempotency_keys" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY idempotency_keys_tenant ON "idempotency_keys" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
ALTER TABLE "email_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY email_messages_tenant ON "email_messages" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
ALTER TABLE "email_recipients" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY email_recipients_tenant ON "email_recipients" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
ALTER TABLE "email_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY email_events_tenant ON "email_events" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint
ALTER TABLE "outbox_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY outbox_events_tenant ON "outbox_events" USING ("organization_id" = app_org_id()) WITH CHECK ("organization_id" = app_org_id());--> statement-breakpoint

-- email_events is append-only (privileges + trigger, like audit_logs)
CREATE FUNCTION email_events_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'email_events is append-only' USING ERRCODE = 'insufficient_privilege'; END $$;--> statement-breakpoint
CREATE TRIGGER email_events_no_update BEFORE UPDATE OR DELETE ON "email_events" FOR EACH ROW EXECUTE FUNCTION email_events_immutable();--> statement-breakpoint
CREATE TRIGGER email_events_no_truncate BEFORE TRUNCATE ON "email_events" FOR EACH STATEMENT EXECUTE FUNCTION email_events_immutable();--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON "idempotency_keys", "email_messages", "email_recipients", "outbox_events" TO ddotmail_app;--> statement-breakpoint
GRANT SELECT, INSERT ON "email_events" TO ddotmail_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "idempotency_keys", "email_messages", "email_recipients", "outbox_events" TO ddotmail_admin;--> statement-breakpoint
GRANT SELECT, INSERT ON "email_events" TO ddotmail_admin;
