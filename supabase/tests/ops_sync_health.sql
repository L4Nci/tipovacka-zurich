-- Rollback-only checks for ops sync health and the Telegram alert state machine
-- (migration 20261205190000_ops_sync_health.sql).
-- Run only against local or isolated staging after that migration.
-- This script never sends a message: pg_net requests are not started until
-- commit, and the script always ends in ROLLBACK.

BEGIN;

CREATE FUNCTION pg_temp.hc(p_key text) RETURNS text
LANGUAGE sql
AS $$
  SELECT c ->> 'status'
  FROM jsonb_array_elements(tipovacka_private.compute_sync_health() -> 'checks') c
  WHERE c ->> 'key' = p_key;
$$;

CREATE FUNCTION pg_temp.st(p_key text) RETURNS tipovacka_private.ops_alert_state
LANGUAGE sql
AS $$
  SELECT s FROM tipovacka_private.ops_alert_state s WHERE s.check_key = p_key;
$$;

INSERT INTO public.sports (id, slug, name)
VALUES ('ops-test-sport', 'ops-test-sport', 'Ops Test Sport');

INSERT INTO public.participants (id, sport_id, name, short_name)
VALUES
  ('ops-test-home', 'ops-test-sport', 'Ops Home', 'OTH'),
  ('ops-test-away', 'ops-test-sport', 'Ops Away', 'OTA');

INSERT INTO public.tournaments (id, sport_id, slug, name, status)
VALUES
  ('ops-test-fresh', 'ops-test-sport', 'ops-test-fresh', 'Ops Fresh', 'active'),
  ('ops-test-warn', 'ops-test-sport', 'ops-test-warn', 'Ops Warn', 'active'),
  ('ops-test-crit', 'ops-test-sport', 'ops-test-crit', 'Ops Crit', 'active'),
  ('ops-test-never', 'ops-test-sport', 'ops-test-never', 'Ops Never', 'active'),
  ('ops-test-off', 'ops-test-sport', 'ops-test-off', 'Ops Off', 'active'),
  ('ops-test-hidden', 'ops-test-sport', 'ops-test-hidden', 'Ops Hidden', 'hidden'),
  ('ops-test-done', 'ops-test-sport', 'ops-test-done', 'Ops Done', 'active'),
  ('ops-test-stuck', 'ops-test-sport', 'ops-test-stuck', 'Ops Stuck', 'active');

-- One open match (future lock) per tournament, except "done" (finished only)
-- and "stuck" (lock passed 7 h ago, still unfinished).
INSERT INTO public.matches (
  id, tournament_id, home_participant_id, away_participant_id,
  start_time_utc, lock_time_utc, status, home_score, away_score
)
SELECT
  'ops-test-m-' || t.id,
  t.id,
  'ops-test-home',
  'ops-test-away',
  CASE t.id
    WHEN 'ops-test-done' THEN now() - interval '2 days'
    WHEN 'ops-test-stuck' THEN now() - interval '7 hours'
    ELSE now() + interval '1 day'
  END,
  CASE t.id
    WHEN 'ops-test-done' THEN now() - interval '2 days'
    WHEN 'ops-test-stuck' THEN now() - interval '7 hours'
    ELSE now() + interval '1 day'
  END,
  CASE t.id WHEN 'ops-test-done' THEN 'finished' ELSE 'scheduled' END,
  CASE t.id WHEN 'ops-test-done' THEN 2 END,
  CASE t.id WHEN 'ops-test-done' THEN 1 END
FROM public.tournaments t
WHERE t.id LIKE 'ops-test-%';

INSERT INTO tipovacka_private.football_data_sync_state
  (tournament_id, enabled, last_success_at, last_summary)
VALUES
  ('ops-test-fresh', true, now() - interval '5 minutes', '{}'),
  ('ops-test-warn', true, now() - interval '45 minutes', '{}'),
  ('ops-test-crit', true, now() - interval '120 minutes', '{}'),
  ('ops-test-never', true, NULL, '{}'),
  ('ops-test-off', false, now() - interval '5 minutes', '{}'),
  ('ops-test-hidden', true, now() - interval '5 minutes', '{}'),
  ('ops-test-done', true, now() - interval '5 minutes', '{}'),
  ('ops-test-stuck', true, now() - interval '5 minutes', '{}');

INSERT INTO tipovacka_private.hockey_sync_state
  (tournament_id, enabled, last_success_at, last_summary)
VALUES ('ops-test-fresh', true, now() - interval '20 minutes', '{}');

-- mma_sync_state rows need a full MMA event/season chain, so reuse up to three
-- existing rows and move their schedule inside this rolled-back transaction.
CREATE TEMP TABLE ops_test_mma ON COMMIT DROP AS
SELECT row_number() OVER (ORDER BY s.tournament_id) AS rn, s.tournament_id
FROM (
  SELECT tournament_id FROM tipovacka_private.mma_sync_state
  ORDER BY tournament_id LIMIT 3
) s;

UPDATE tipovacka_private.mma_sync_state s
SET next_sync_at = CASE o.rn
  WHEN 1 THEN now() + interval '1 hour'
  WHEN 2 THEN now() - interval '2 hours'
  ELSE now() - interval '10 hours'
END
FROM ops_test_mma o
WHERE s.tournament_id = o.tournament_id;

-- Thresholds and pause rules.
DO $$
BEGIN
  IF pg_temp.hc('football:ops-test-fresh') IS DISTINCT FROM 'ok'
    OR pg_temp.hc('football:ops-test-warn') IS DISTINCT FROM 'warn'
    OR pg_temp.hc('football:ops-test-crit') IS DISTINCT FROM 'critical'
    OR pg_temp.hc('football:ops-test-never') IS DISTINCT FROM 'critical'
    OR pg_temp.hc('football:ops-test-stuck') IS DISTINCT FROM 'ok' THEN
    RAISE EXCEPTION 'Football/hockey freshness thresholds are wrong.';
  END IF;

  IF pg_temp.hc('football:ops-test-off') IS DISTINCT FROM 'paused'
    OR pg_temp.hc('football:ops-test-hidden') IS DISTINCT FROM 'paused'
    OR pg_temp.hc('football:ops-test-done') IS DISTINCT FROM 'paused' THEN
    RAISE EXCEPTION 'Disabled, hidden or finished tournaments must be paused, not alerting.';
  END IF;

  IF pg_temp.hc('hockey:ops-test-fresh') IS DISTINCT FROM 'ok' THEN
    RAISE EXCEPTION 'Hockey source was not evaluated.';
  END IF;

  IF (SELECT count(*) FROM ops_test_mma) < 3 THEN
    RAISE NOTICE 'Skipping MMA lateness checks: fewer than 3 mma_sync_state rows.';
  ELSIF pg_temp.hc('mma:' || (SELECT tournament_id FROM ops_test_mma WHERE rn = 1)) IS DISTINCT FROM 'ok'
    OR pg_temp.hc('mma:' || (SELECT tournament_id FROM ops_test_mma WHERE rn = 2)) IS DISTINCT FROM 'warn'
    OR pg_temp.hc('mma:' || (SELECT tournament_id FROM ops_test_mma WHERE rn = 3)) IS DISTINCT FROM 'critical' THEN
    RAISE EXCEPTION 'MMA lateness thresholds are wrong.';
  END IF;

  IF pg_temp.hc('integrity:stuck_matches') NOT IN ('warn', 'critical') THEN
    RAISE EXCEPTION 'A match unfinished 7 h after lock was not flagged.';
  END IF;
END $$;

UPDATE public.matches
SET lock_time_utc = now() - interval '30 hours'
WHERE id = 'ops-test-m-ops-test-stuck';

DO $$
BEGIN
  IF pg_temp.hc('integrity:stuck_matches') IS DISTINCT FROM 'critical' THEN
    RAISE EXCEPTION 'A match unfinished 30 h after lock must be critical.';
  END IF;
END $$;

-- MMA sleep switch pauses every MMA check.
INSERT INTO public.app_feature_flags (key, enabled, is_public)
VALUES ('mma_enabled', false, false)
ON CONFLICT (key) DO UPDATE SET enabled = false;

DO $$
BEGIN
  IF (SELECT count(*) FROM ops_test_mma) >= 3 AND (
    pg_temp.hc('mma:' || (SELECT tournament_id FROM ops_test_mma WHERE rn = 2)) IS DISTINCT FROM 'paused'
    OR pg_temp.hc('mma:' || (SELECT tournament_id FROM ops_test_mma WHERE rn = 3)) IS DISTINCT FROM 'paused'
  ) THEN
    RAISE EXCEPTION 'mma_enabled=false did not pause MMA checks.';
  END IF;
END $$;

-- Alert state machine.
SELECT tipovacka_private.ops_alert_tick();

DO $$
BEGIN
  -- A new problem is recorded and either sent or still owed.
  IF (pg_temp.st('football:ops-test-crit')).status IS DISTINCT FROM 'critical'
    OR NOT ((pg_temp.st('football:ops-test-crit')).pending IS NOT DISTINCT FROM 'alert'
            OR (pg_temp.st('football:ops-test-crit')).last_notified_at IS NOT NULL) THEN
    RAISE EXCEPTION 'A new critical problem was neither notified nor kept pending.';
  END IF;

  -- Healthy and paused checks never owe a message.
  IF (pg_temp.st('football:ops-test-fresh')).pending IS NOT NULL
    OR (pg_temp.st('football:ops-test-off')).pending IS NOT NULL
    OR (pg_temp.st('football:ops-test-off')).status IS DISTINCT FROM 'paused' THEN
    RAISE EXCEPTION 'Healthy or paused checks must not notify.';
  END IF;
END $$;

-- Reminder after 6 h of continuing critical state.
UPDATE tipovacka_private.ops_alert_state
SET pending = NULL, last_notified_at = now() - interval '7 hours'
WHERE check_key = 'football:ops-test-crit';

SELECT tipovacka_private.ops_alert_tick();

DO $$
BEGIN
  IF NOT ((pg_temp.st('football:ops-test-crit')).pending IS NOT DISTINCT FROM 'reminder'
          OR COALESCE((pg_temp.st('football:ops-test-crit')).last_notified_at > now() - interval '1 hour', false)) THEN
    RAISE EXCEPTION 'Critical state lasting more than 6 h did not produce a reminder.';
  END IF;
END $$;

-- A reminder is not sent again right after a fresh notification.
UPDATE tipovacka_private.ops_alert_state
SET pending = NULL, last_notified_at = now() - interval '1 hour'
WHERE check_key = 'football:ops-test-crit';

SELECT tipovacka_private.ops_alert_tick();

DO $$
BEGIN
  IF (pg_temp.st('football:ops-test-crit')).pending IS NOT NULL THEN
    RAISE EXCEPTION 'A reminder was owed less than 6 h after the last notification.';
  END IF;
END $$;

-- Recovery.
UPDATE tipovacka_private.football_data_sync_state
SET last_success_at = now()
WHERE tournament_id = 'ops-test-crit';

SELECT tipovacka_private.ops_alert_tick();

DO $$
BEGIN
  -- Recovery is either still owed, or was just sent (last_notified_at = now(),
  -- which is the transaction start; it was set to now() - 1 h above).
  IF (pg_temp.st('football:ops-test-crit')).status IS DISTINCT FROM 'ok'
    OR NOT ((pg_temp.st('football:ops-test-crit')).pending IS NOT DISTINCT FROM 'recovery'
            OR ((pg_temp.st('football:ops-test-crit')).pending IS NULL
                AND COALESCE((pg_temp.st('football:ops-test-crit')).last_notified_at > now() - interval '1 minute', false))) THEN
    RAISE EXCEPTION 'Recovery was neither sent nor kept pending.';
  END IF;
END $$;

-- Digest text is built from counts only.
DO $$
DECLARE
  v_text text := tipovacka_private.ops_digest_text(tipovacka_private.compute_sync_health());
BEGIN
  IF v_text NOT LIKE '%denní přehled%' OR v_text NOT LIKE '%tipů za 24 h%' OR v_text NOT LIKE '%odehráno za 24 h%' THEN
    RAISE EXCEPTION 'Digest text is malformed: %', v_text;
  END IF;
END $$;

-- Regression: "odehráno za 24 h" counts matches that STARTED in the last 24 h.
-- A finished match that started 3 days ago but was touched just now (sync does
-- that) must not change the digest; one that started 2 h ago must.
DO $$
DECLARE
  v_before text;
  v_after_old text;
  v_after_new text;
  v_template public.matches%ROWTYPE;
BEGIN
  SELECT m.* INTO v_template
  FROM public.matches m JOIN public.tournaments t ON t.id = m.tournament_id
  WHERE t.status = 'active' LIMIT 1;
  IF NOT FOUND THEN
    RAISE NOTICE 'digest regression skipped: no active match to copy';
    RETURN;
  END IF;

  v_before := tipovacka_private.ops_digest_text(tipovacka_private.compute_sync_health());

  INSERT INTO public.matches
  SELECT (jsonb_populate_record(NULL::public.matches, to_jsonb(v_template) || jsonb_build_object(
    'id', gen_random_uuid()::text, 'external_id', NULL, 'status', 'finished',
    'start_time_utc', now() - interval '3 days', 'lock_time_utc', now() - interval '3 days',
    'created_at', now() - interval '3 days', 'updated_at', now()))).*;
  v_after_old := tipovacka_private.ops_digest_text(tipovacka_private.compute_sync_health());
  IF v_after_old IS DISTINCT FROM v_before THEN
    RAISE EXCEPTION 'Old finished match changed the digest: % vs %', v_before, v_after_old;
  END IF;

  INSERT INTO public.matches
  SELECT (jsonb_populate_record(NULL::public.matches, to_jsonb(v_template) || jsonb_build_object(
    'id', gen_random_uuid()::text, 'external_id', NULL, 'status', 'finished',
    'start_time_utc', now() - interval '2 hours', 'lock_time_utc', now() - interval '2 hours',
    'created_at', now() - interval '3 days', 'updated_at', now()))).*;
  v_after_new := tipovacka_private.ops_digest_text(tipovacka_private.compute_sync_health());
  IF v_after_new IS NOT DISTINCT FROM v_after_old THEN
    RAISE EXCEPTION 'Recent finished match was not counted in the digest.';
  END IF;
END $$;

-- Privileges: only the admin RPC is exposed, and only to authenticated.
DO $$
BEGIN
  IF has_function_privilege('anon', 'public.get_admin_sync_health()', 'EXECUTE')
    OR NOT has_function_privilege('authenticated', 'public.get_admin_sync_health()', 'EXECUTE') THEN
    RAISE EXCEPTION 'get_admin_sync_health grants are wrong.';
  END IF;

  IF has_function_privilege('anon', 'tipovacka_private.compute_sync_health()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'tipovacka_private.compute_sync_health()', 'EXECUTE')
    OR has_function_privilege('anon', 'tipovacka_private.ops_alert_tick()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'tipovacka_private.ops_alert_tick()', 'EXECUTE')
    OR has_function_privilege('anon', 'tipovacka_private.telegram_send(text)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'tipovacka_private.telegram_send(text)', 'EXECUTE')
    OR has_function_privilege('anon', 'tipovacka_private.ops_alert_test()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'tipovacka_private.ops_alert_test()', 'EXECUTE') THEN
    RAISE EXCEPTION 'A private ops function is executable by a client role.';
  END IF;

  IF has_table_privilege('anon', 'tipovacka_private.ops_alert_state', 'SELECT')
    OR has_table_privilege('authenticated', 'tipovacka_private.ops_alert_state', 'SELECT') THEN
    RAISE EXCEPTION 'ops_alert_state is readable by a client role.';
  END IF;
END $$;

-- A signed-in non-admin is refused.
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-0000000009ff","role":"authenticated"}',
  true
);
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000009ff', true);

DO $$
BEGIN
  BEGIN
    PERFORM public.get_admin_sync_health();
    RAISE EXCEPTION 'A non-admin read the sync health.';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;

RESET ROLE;

ROLLBACK;
