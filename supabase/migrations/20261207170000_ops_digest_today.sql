-- Ranní přehled: nová sekce "Dnes se hraje" (zápasy od teď do půlnoci pražského času).
-- Mění se jen text přehledu. Zpětně: znovu spustit 20261207150000_ops_digest_by_tournament.sql.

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
  v_today text := '';
  v_day date := (now() AT TIME ZONE 'Europe/Prague')::date;
BEGIN
  SELECT count(*) INTO v_problems
  FROM jsonb_array_elements(p_health -> 'checks') c
  WHERE c ->> 'status' IN ('warn', 'critical');

  -- Dnes se hraje: zápasy, které ještě začnou (od teď do půlnoci pražského času).
  -- Zápasy po půlnoci patří do přehledu dalšího dne.
  FOR r IN
    SELECT
      t.sport_id,
      t.name AS tournament_name,
      count(*) AS games,
      to_char(min(m.start_time_utc) AT TIME ZONE 'Europe/Prague', 'HH24:MI') AS first_start
    FROM public.matches m
    JOIN public.tournaments t ON t.id = m.tournament_id
    WHERE t.status = 'active'
      AND m.status <> 'cancelled'
      AND m.start_time_utc > now()
      AND (m.start_time_utc AT TIME ZONE 'Europe/Prague')::date = v_day
    GROUP BY t.sport_id, t.id, t.name
    ORDER BY t.sport_id, t.name
  LOOP
    v_today := v_today || format(
      E'\n%s %s: %s %s · první %s',
      CASE r.sport_id WHEN 'football' THEN '⚽' WHEN 'hockey' THEN '🏒' ELSE '🏅' END,
      r.tournament_name, r.games,
      CASE WHEN r.games = 1 THEN 'zápas' WHEN r.games BETWEEN 2 AND 4 THEN 'zápasy' ELSE 'zápasů' END,
      r.first_start
    );
  END LOOP;
  IF v_today = '' THEN v_today := E'\nDo půlnoci už se nehraje žádný zápas.'; END IF;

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
    || E'\n\n📅 Dnes se hraje' || v_today
    || v_lines
    || format(E'\n\n🎯 tipů za 24 h: %s', v_predictions);
END;
$$;
