-- Switches the Telegram alert tick on. Apply ONLY after:
--   1. 20261205190000_ops_sync_health.sql is applied,
--   2. Vault secrets telegram_bot_token and telegram_chat_id exist,
--   3. SELECT tipovacka_private.ops_alert_test(); delivered a message.
--
-- Rollback:  SELECT cron.unschedule('ops-alert-tick');
--            SELECT cron.unschedule('ops-cron-details-prune');

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

GRANT USAGE ON SCHEMA cron TO postgres;

-- cron.schedule() with an existing job name replaces that job, so re-applying
-- this migration is safe.
SELECT cron.schedule(
  'ops-alert-tick',
  '*/10 * * * *',
  $$SELECT tipovacka_private.ops_alert_tick()$$
);

-- pg_cron never prunes cron.job_run_details on its own.
SELECT cron.schedule(
  'ops-cron-details-prune',
  '17 3 * * *',
  $$DELETE FROM cron.job_run_details WHERE end_time < now() - interval '7 days'$$
);
