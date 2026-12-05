-- Ops sync health ("semafor") and Telegram alerting.
--
-- Health is derived ONLY from timestamps already stored in the database
-- (sync-state tables and matches), never from what a cron job reports about
-- itself. Nothing here changes scoring, matches, predictions or sync code.
--
-- Rollout is staged on purpose:
--   1. this migration: functions + private state table + pg_net (no schedule);
--   2. owner stores Telegram secrets in Vault and runs ops_alert_test();
--   3. the separate schedule migration switches the alert tick on.
-- Without Vault secrets every send is a silent no-op.

CREATE EXTENSION IF NOT EXISTS pg_net;

-- ---------------------------------------------------------------------------
-- Private alert state (deny-all: only SECURITY DEFINER functions touch it).
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS tipovacka_private.ops_alert_state (
  check_key text PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('ok', 'warn', 'critical', 'paused')),
  since timestamptz NOT NULL DEFAULT now(),
  detail text,
  -- Notification still owed to the owner; cleared only after a send succeeded.
  pending text CHECK (pending IN ('alert', 'recovery', 'reminder')),
  last_notified_at timestamptz
);

ALTER TABLE tipovacka_private.ops_alert_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE tipovacka_private.ops_alert_state FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Small helpers.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION tipovacka_private.ops_status_rank(p_status text)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE p_status WHEN 'critical' THEN 2 WHEN 'warn' THEN 1 ELSE 0 END;
$$;

CREATE OR REPLACE FUNCTION tipovacka_private.ops_check(
  p_key text,
  p_kind text,
  p_status text,
  p_message text,
  p_extra jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'key', p_key,
    'kind', p_kind,
    'status', p_status,
    'message', p_message
  ) || COALESCE(p_extra, '{}'::jsonb);
$$;

-- ---------------------------------------------------------------------------
-- Health computation.
--
-- Status values: ok | warn | critical | paused (paused never raises overall).
-- Football/hockey run on a 15-minute cron: warn after two missed runs (>30 min),
-- critical after >90 min. MMA is schedule-driven (next_sync_at), so lateness is
-- measured against its own schedule. MMA checks are paused when the
-- app_feature_flags row 'mma_enabled' exists and is disabled.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION tipovacka_private.compute_sync_health()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now timestamptz := now();
  v_checks jsonb := '[]'::jsonb;
  v_overall text := 'ok';
  r record;
  v_status text;
  v_msg text;
  v_age numeric;
  v_late numeric;
  v_mma_enabled boolean;
  v_stuck_count integer;
  v_stuck_oldest numeric;
  v_stuck_sample text;
BEGIN
  FOR r IN
    SELECT
      'football'::text AS source,
      s.tournament_id,
      s.enabled,
      s.last_success_at,
      t.status AS tournament_status,
      EXISTS (
        SELECT 1 FROM public.matches m
        WHERE m.tournament_id = s.tournament_id AND m.status <> 'finished'
      ) AS has_open
    FROM tipovacka_private.football_data_sync_state s
    LEFT JOIN public.tournaments t ON t.id = s.tournament_id
    UNION ALL
    SELECT
      'hockey'::text,
      s.tournament_id,
      s.enabled,
      s.last_success_at,
      t.status,
      EXISTS (
        SELECT 1 FROM public.matches m
        WHERE m.tournament_id = s.tournament_id AND m.status <> 'finished'
      )
    FROM tipovacka_private.hockey_sync_state s
    LEFT JOIN public.tournaments t ON t.id = s.tournament_id
    ORDER BY 1, 2
  LOOP
    v_age := NULL;
    IF NOT COALESCE(r.enabled, false) THEN
      v_status := 'paused';
      v_msg := 'synchronizace je vypnutá (enabled=false)';
    ELSIF r.tournament_status IS DISTINCT FROM 'active' THEN
      v_status := 'paused';
      v_msg := format('turnaj není aktivní (status=%s)', COALESCE(r.tournament_status, 'chybí'));
    ELSIF NOT r.has_open THEN
      v_status := 'paused';
      v_msg := 'žádné nedohrané zápasy';
    ELSIF r.last_success_at IS NULL THEN
      v_status := 'critical';
      v_msg := 'synchronizace ještě nikdy neuspěla';
    ELSE
      v_age := round(extract(epoch FROM (v_now - r.last_success_at)) / 60);
      v_status := CASE
        WHEN v_age <= 30 THEN 'ok'
        WHEN v_age <= 90 THEN 'warn'
        ELSE 'critical'
      END;
      v_msg := format('poslední úspěšný běh před %s min (limit 30)', v_age);
    END IF;

    v_checks := v_checks || jsonb_build_array(tipovacka_private.ops_check(
      r.source || ':' || r.tournament_id,
      'sync',
      v_status,
      v_msg,
      jsonb_build_object(
        'source', r.source,
        'tournament_id', r.tournament_id,
        'last_success_at', r.last_success_at,
        'age_minutes', v_age
      )
    ));
    IF v_status <> 'paused'
       AND tipovacka_private.ops_status_rank(v_status) > tipovacka_private.ops_status_rank(v_overall) THEN
      v_overall := v_status;
    END IF;
  END LOOP;

  v_mma_enabled := COALESCE(
    (SELECT f.enabled FROM public.app_feature_flags f WHERE f.key = 'mma_enabled'),
    true
  );

  FOR r IN
    SELECT s.tournament_id, s.next_sync_at, s.last_success_at
    FROM tipovacka_private.mma_sync_state s
    ORDER BY s.tournament_id
  LOOP
    v_late := NULL;
    IF NOT v_mma_enabled THEN
      v_status := 'paused';
      v_msg := 'MMA je uspané (mma_enabled=false)';
    ELSIF r.next_sync_at IS NULL THEN
      v_status := 'warn';
      v_msg := 'chybí naplánovaný další běh (next_sync_at)';
    ELSE
      v_late := round(extract(epoch FROM (v_now - r.next_sync_at)) / 60);
      v_status := CASE
        WHEN v_late <= 45 THEN 'ok'
        WHEN v_late <= 360 THEN 'warn'
        ELSE 'critical'
      END;
      v_msg := CASE
        WHEN v_late <= 0 THEN 'podle plánu'
        ELSE format('termín dalšího běhu je zmeškaný o %s min', v_late)
      END;
    END IF;

    v_checks := v_checks || jsonb_build_array(tipovacka_private.ops_check(
      'mma:' || r.tournament_id,
      'sync',
      v_status,
      v_msg,
      jsonb_build_object(
        'source', 'mma',
        'tournament_id', r.tournament_id,
        'last_success_at', r.last_success_at,
        'next_sync_at', r.next_sync_at,
        'late_minutes', v_late
      )
    ));
    IF v_status <> 'paused'
       AND tipovacka_private.ops_status_rank(v_status) > tipovacka_private.ops_status_rank(v_overall) THEN
      v_overall := v_status;
    END IF;
  END LOOP;

  -- Integrity: matches of active tournaments that should be long over.
  SELECT
    count(*)::integer,
    max(extract(epoch FROM (v_now - m.lock_time_utc))) / 3600.0
  INTO v_stuck_count, v_stuck_oldest
  FROM public.matches m
  JOIN public.tournaments t ON t.id = m.tournament_id
  WHERE t.status = 'active'
    AND m.status <> 'finished'
    AND m.lock_time_utc < v_now - interval '6 hours';

  SELECT string_agg(x.id, ', ' ORDER BY x.lock_time_utc)
  INTO v_stuck_sample
  FROM (
    SELECT m.id, m.lock_time_utc
    FROM public.matches m
    JOIN public.tournaments t ON t.id = m.tournament_id
    WHERE t.status = 'active'
      AND m.status <> 'finished'
      AND m.lock_time_utc < v_now - interval '6 hours'
    ORDER BY m.lock_time_utc
    LIMIT 3
  ) x;

  v_status := CASE
    WHEN v_stuck_count = 0 THEN 'ok'
    WHEN v_stuck_oldest > 24 THEN 'critical'
    ELSE 'warn'
  END;
  v_checks := v_checks || jsonb_build_array(tipovacka_private.ops_check(
    'integrity:stuck_matches',
    'integrity',
    v_status,
    CASE
      WHEN v_stuck_count = 0 THEN 'žádný zápas bez výsledku déle než 6 h po uzávěrce'
      ELSE format(
        '%s zápasů bez výsledku déle než 6 h po uzávěrce (nejstarší %s h): %s',
        v_stuck_count, round(v_stuck_oldest), v_stuck_sample
      )
    END,
    jsonb_build_object('count', v_stuck_count, 'oldest_hours', round(v_stuck_oldest))
  ));
  IF tipovacka_private.ops_status_rank(v_status) > tipovacka_private.ops_status_rank(v_overall) THEN
    v_overall := v_status;
  END IF;

  RETURN jsonb_build_object(
    'generated_at', v_now,
    'overall', v_overall,
    'thresholds', jsonb_build_object(
      'sync_warn_minutes', 30,
      'sync_critical_minutes', 90,
      'mma_warn_late_minutes', 45,
      'mma_critical_late_minutes', 360,
      'stuck_match_hours', 6
    ),
    'checks', v_checks
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Admin-facing RPC (for the future admin tile). Same gate as
-- get_admin_operations_summary().
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_admin_sync_health()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF (SELECT public.current_player_id()) IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Platform admin access required.'
      USING ERRCODE = '42501';
  END IF;

  RETURN tipovacka_private.compute_sync_health();
END;
$$;

-- ---------------------------------------------------------------------------
-- Telegram sender. Token and chat id live only in Supabase Vault
-- (names: telegram_bot_token, telegram_chat_id). Missing secrets or a failed
-- enqueue return NULL and never raise, so a broken alert channel cannot break
-- the cron job that calls it.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION tipovacka_private.telegram_send(p_text text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_token text;
  v_chat text;
  v_request bigint;
BEGIN
  SELECT decrypted_secret INTO v_token
  FROM vault.decrypted_secrets WHERE name = 'telegram_bot_token';
  SELECT decrypted_secret INTO v_chat
  FROM vault.decrypted_secrets WHERE name = 'telegram_chat_id';

  IF v_token IS NULL OR v_chat IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT net.http_post(
    url := 'https://api.telegram.org/bot' || v_token || '/sendMessage',
    body := jsonb_build_object(
      'chat_id', v_chat,
      'text', left(p_text, 3800),
      'disable_web_page_preview', true
    ),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 5000
  ) INTO v_request;

  RETURN v_request;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'telegram_send failed: %', SQLERRM;
  RETURN NULL;
END;
$$;

-- ---------------------------------------------------------------------------
-- Daily digest text (counts only, no personal data).
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION tipovacka_private.ops_digest_text(p_health jsonb)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lines text := '';
  r record;
  v_problems integer;
  v_predictions integer;
BEGIN
  SELECT count(*) INTO v_problems
  FROM jsonb_array_elements(p_health -> 'checks') c
  WHERE c ->> 'status' IN ('warn', 'critical');

  FOR r IN
    SELECT
      t.sport_id,
      count(*) FILTER (
        WHERE m.status = 'finished' AND m.updated_at >= now() - interval '24 hours'
      ) AS finished_24h,
      count(*) FILTER (WHERE m.created_at >= now() - interval '24 hours') AS new_24h,
      count(*) FILTER (
        WHERE m.status <> 'finished'
          AND m.lock_time_utc > now()
          AND m.lock_time_utc <= now() + interval '24 hours'
      ) AS locking_24h
    FROM public.matches m
    JOIN public.tournaments t ON t.id = m.tournament_id
    WHERE t.status = 'active'
    GROUP BY t.sport_id
    ORDER BY t.sport_id
  LOOP
    v_lines := v_lines || format(
      E'\n• %s: %s ukončených, %s nových zápasů, %s uzávěrek v příštích 24 h',
      r.sport_id, r.finished_24h, r.new_24h, r.locking_24h
    );
  END LOOP;

  SELECT count(*) INTO v_predictions
  FROM public.predictions WHERE created_at >= now() - interval '24 hours';

  RETURN
    CASE p_health ->> 'overall'
      WHEN 'ok' THEN '🟢'
      WHEN 'warn' THEN '🟠'
      ELSE '🔴'
    END
    || ' PickBravo · denní přehled'
    || E'\nStav synchronizací: ' || (p_health ->> 'overall')
    || format(' (%s problémů)', v_problems)
    || v_lines
    || format(E'\n• tipů za 24 h: %s', v_predictions);
END;
$$;

-- ---------------------------------------------------------------------------
-- Alert tick: state machine + one batched message + daily digest.
--
-- A notification is OWED (pending) when a check turns warn/critical, when it
-- recovers, or when a critical check has lasted 6 h since the last message.
-- pending is cleared only after a send succeeded, so a broken channel retries
-- on the next tick instead of silently dropping alerts.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION tipovacka_private.ops_alert_tick()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_health jsonb;
  v_check jsonb;
  v_key text;
  v_status text;
  v_msg text;
  v_state tipovacka_private.ops_alert_state%ROWTYPE;
  v_found boolean;
  v_pending text;
  v_lines text[] := ARRAY[]::text[];
  v_keys text[] := ARRAY[]::text[];
  v_text text;
  v_request bigint;
  v_prague timestamp;
  v_digest_last timestamptz;
  r record;
BEGIN
  v_health := tipovacka_private.compute_sync_health();

  FOR v_check IN SELECT value FROM jsonb_array_elements(v_health -> 'checks')
  LOOP
    v_key := v_check ->> 'key';
    v_status := v_check ->> 'status';
    v_msg := v_check ->> 'message';

    SELECT * INTO v_state FROM tipovacka_private.ops_alert_state WHERE check_key = v_key;
    v_found := FOUND;

    IF NOT v_found THEN
      INSERT INTO tipovacka_private.ops_alert_state (check_key, status, since, detail, pending)
      VALUES (
        v_key, v_status, now(), v_msg,
        CASE WHEN v_status IN ('warn', 'critical') THEN 'alert' END
      );
    ELSIF v_state.status <> v_status THEN
      v_pending := CASE
        WHEN v_status IN ('warn', 'critical') THEN 'alert'
        WHEN v_status = 'ok' AND v_state.status IN ('warn', 'critical') THEN 'recovery'
        ELSE NULL
      END;
      UPDATE tipovacka_private.ops_alert_state
      SET status = v_status, since = now(), detail = v_msg, pending = v_pending
      WHERE check_key = v_key;
    ELSE
      UPDATE tipovacka_private.ops_alert_state
      SET detail = v_msg,
          pending = CASE
            WHEN v_state.pending IS NOT NULL THEN v_state.pending
            WHEN v_status = 'critical'
                 AND v_state.last_notified_at IS NOT NULL
                 AND v_state.last_notified_at < now() - interval '6 hours' THEN 'reminder'
            ELSE NULL
          END
      WHERE check_key = v_key;
    END IF;
  END LOOP;

  FOR r IN
    SELECT check_key, status, detail, pending, since
    FROM tipovacka_private.ops_alert_state
    WHERE pending IS NOT NULL AND check_key NOT LIKE '\_%'
    ORDER BY check_key
  LOOP
    v_keys := v_keys || r.check_key;
    v_lines := v_lines || CASE r.pending
      WHEN 'recovery' THEN format('🟢 %s — znovu v pořádku · %s', r.check_key, r.detail)
      WHEN 'reminder' THEN format(
        '🔴 (připomínka) %s — %s · trvá od %s',
        r.check_key, r.detail,
        to_char(r.since AT TIME ZONE 'Europe/Prague', 'DD.MM. HH24:MI')
      )
      ELSE format(
        '%s %s — %s',
        CASE r.status WHEN 'critical' THEN '🔴' ELSE '🟠' END,
        r.check_key, r.detail
      )
    END;
  END LOOP;

  IF array_length(v_lines, 1) IS NOT NULL THEN
    v_text := E'PickBravo · hlídač synchronizací\n' || array_to_string(v_lines, E'\n');
    v_request := tipovacka_private.telegram_send(v_text);
    IF v_request IS NOT NULL THEN
      UPDATE tipovacka_private.ops_alert_state
      SET pending = NULL, last_notified_at = now()
      WHERE check_key = ANY (v_keys);
    END IF;
  END IF;

  -- Daily digest: first tick at/after 08:00 Prague time, once per local day.
  v_prague := now() AT TIME ZONE 'Europe/Prague';
  SELECT last_notified_at INTO v_digest_last
  FROM tipovacka_private.ops_alert_state WHERE check_key = '_digest';

  IF extract(hour FROM v_prague) >= 8
     AND (
       v_digest_last IS NULL
       OR (v_digest_last AT TIME ZONE 'Europe/Prague')::date < v_prague::date
     ) THEN
    v_request := tipovacka_private.telegram_send(
      tipovacka_private.ops_digest_text(v_health)
    );
    IF v_request IS NOT NULL THEN
      INSERT INTO tipovacka_private.ops_alert_state (check_key, status, last_notified_at)
      VALUES ('_digest', 'ok', now())
      ON CONFLICT (check_key) DO UPDATE SET last_notified_at = EXCLUDED.last_notified_at;
    END IF;
  END IF;

  RETURN COALESCE(array_length(v_lines, 1), 0);
END;
$$;

-- Manual end-to-end check of the Telegram channel (run once from the SQL editor).
CREATE OR REPLACE FUNCTION tipovacka_private.ops_alert_test()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_request bigint;
BEGIN
  v_request := tipovacka_private.telegram_send(
    '✅ PickBravo hlídač: testovací zpráva. Aktuální stav synchronizací: '
    || (tipovacka_private.compute_sync_health() ->> 'overall')
  );
  IF v_request IS NULL THEN
    RAISE NOTICE 'Nothing was queued: Vault secrets telegram_bot_token / telegram_chat_id are missing or the send failed.';
  END IF;
  RETURN v_request;
END;
$$;

-- ---------------------------------------------------------------------------
-- Privileges: private helpers are callable only by the owner/definer chain.
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION tipovacka_private.ops_status_rank(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION tipovacka_private.ops_check(text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION tipovacka_private.compute_sync_health() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION tipovacka_private.telegram_send(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION tipovacka_private.ops_digest_text(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION tipovacka_private.ops_alert_tick() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION tipovacka_private.ops_alert_test() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.get_admin_sync_health() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_sync_health() TO authenticated;
