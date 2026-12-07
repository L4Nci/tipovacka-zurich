-- Hokej nemá remízu (po prodloužení/nájezdech vždy vítěz). Dosud to v DB hlídal
-- jen trigger lock_hockey_prediction, a to jen pro zápasy z NHL a hokej.cz
-- (provider_name). Zápasy MS 2027 nemají provider_name, takže remíza by prošla
-- API. Tento trigger platí pro VŠECHNY hokejové turnaje (sport_id = 'hockey').
-- Zámek času zůstává v RLS politice predictions (now() < lock_time_utc).
CREATE OR REPLACE FUNCTION tipovacka_private.guard_hockey_no_draw()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF current_setting('role', true) = 'authenticated'
     AND NEW.predicted_home_score = NEW.predicted_away_score
     AND (TG_OP = 'INSERT'
          OR NEW.match_id IS DISTINCT FROM OLD.match_id
          OR NEW.predicted_home_score IS DISTINCT FROM OLD.predicted_home_score
          OR NEW.predicted_away_score IS DISTINCT FROM OLD.predicted_away_score)
     AND EXISTS (
       SELECT 1 FROM public.matches m
       JOIN public.tournaments t ON t.id = m.tournament_id
       WHERE m.id = NEW.match_id AND t.sport_id = 'hockey'
     ) THEN
    RAISE EXCEPTION 'Hockey prediction cannot be a draw.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION tipovacka_private.guard_hockey_no_draw() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER guard_hockey_no_draw BEFORE INSERT OR UPDATE ON public.predictions
  FOR EACH ROW EXECUTE FUNCTION tipovacka_private.guard_hockey_no_draw();
