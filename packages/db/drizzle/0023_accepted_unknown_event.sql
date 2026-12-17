-- Direct delivery: allow the internal diagnostic event `accepted_unknown` (connection lost after the
-- final SMTP dot, before the reply). Additive. Rollback: revert the code, then if rows exist
-- DELETE FROM email_events WHERE type = 'accepted_unknown' before restoring the old CHECK.
ALTER TABLE "email_events" DROP CONSTRAINT "email_events_type_chk";--> statement-breakpoint
ALTER TABLE "email_events" ADD CONSTRAINT "email_events_type_chk" CHECK ("type" IN ('queued','sent','delivered','deferred','bounced','complained','opened','clicked','suppressed','failed','accepted_unknown'));
