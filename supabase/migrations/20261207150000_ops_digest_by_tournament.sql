-- Ranní přehled do Telegramu: rozdělení podle sportu A soutěže (liga/turnaj).
-- Mění se jen text přehledu. Žádná data, tabulky ani oprávnění (CREATE OR REPLACE
-- zachovává stávající REVOKE). Zpětně: znovu spustit definici z
-- 20261207090000_ops_digest_format.sql.

CREATE OR REPLACE FUNCTION tipovacka_private.ops_digest_text(p_health jsonb)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lines text := '';
  v_sport text;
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
      t.name AS tournament_name,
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
    GROUP BY t.sport_id, t.id, t.name
    ORDER BY t.sport_id, t.name
  LOOP
    IF r.sport_id IS DISTINCT FROM v_sport THEN
      v_sport := r.sport_id;
      v_lines := v_lines || format(
        E'\n\n%s %s',
        CASE r.sport_id WHEN 'football' THEN '⚽' WHEN 'hockey' THEN '🏒' ELSE '🏅' END,
        CASE r.sport_id WHEN 'football' THEN 'Fotbal' WHEN 'hockey' THEN 'Hokej' ELSE r.sport_id END
      );
    END IF;
    v_lines := v_lines || format(
      E'\n• %s\n   odehráno za 24 h: %s · nové: %s · uzávěrky do 24 h: %s',
      r.tournament_name, r.finished_24h, r.new_24h, r.locking_24h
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
    || v_lines
    || format(E'\n\n🎯 tipů za 24 h: %s', v_predictions);
END;
$$;
