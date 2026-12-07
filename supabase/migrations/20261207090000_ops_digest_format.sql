-- Ranní přehled do Telegramu: oprava a čitelnější vzhled.
--
-- Chyba: "ukončených" se počítalo podle matches.updated_at, který synchronizace
-- dotýká i u starých zápasů (přehled ukazoval 224–230 u fotbalu).
-- Oprava: počítají se ukončené zápasy, které ZAČALY v posledních 24 h.
--
-- Mění se jen text přehledu. Žádná data, tabulky ani oprávnění (CREATE OR REPLACE
-- zachovává stávající REVOKE). Zpětně: znovu spustit definici z
-- 20261205190000_ops_sync_health.sql.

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
        WHERE m.status = 'finished'
          AND m.start_time_utc >= now() - interval '24 hours'
          AND m.start_time_utc <= now()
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
      E'\n%s %s\n   odehráno za 24 h: %s · nové zápasy: %s · uzávěrky do 24 h: %s',
      CASE r.sport_id WHEN 'football' THEN '⚽' WHEN 'hockey' THEN '🏒' ELSE '🏅' END,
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
    || E'\nSynchronizace: ' || (p_health ->> 'overall')
    || format(' (problémů: %s)', v_problems)
    || E'\n'
    || v_lines
    || format(E'\n\n🎯 tipů za 24 h: %s', v_predictions);
END;
$$;
