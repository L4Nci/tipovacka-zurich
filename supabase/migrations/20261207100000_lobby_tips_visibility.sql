-- Viditelnost tipů v lobby.
--
-- lobbies.tips_visible:
--   true  (výchozí) = členové lobby vidí tipy ostatních kdykoli (dnešní chování)
--   false           = cizí tipy jsou skryté do uzávěrky konkrétního zápasu;
--                     vlastní tipy a administrátor vidí vždy
--
-- Nastavení jde změnit jen přes RPC set_lobby_tips_visibility (jen vlastník
-- lobby, a jen dokud v lobby není žádný tip). Přímý UPDATE sloupce
-- authenticated nemá (sloupcová oprávnění), trigger to hlídá i pro ostatní role.
--
-- Zpět: DROP TRIGGER/FUNCTION níže, vrátit politiku na
--   USING (is_lobby_member(lobby_id) OR is_admin()) a DROP COLUMN tips_visible.

ALTER TABLE public.lobbies
  ADD COLUMN IF NOT EXISTS tips_visible boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.lobbies_guard_tips_visible()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.tips_visible IS DISTINCT FROM OLD.tips_visible
     AND EXISTS (SELECT 1 FROM public.predictions p WHERE p.lobby_id = OLD.id) THEN
    RAISE EXCEPTION 'Viditelnost tipů nelze změnit, jakmile v lobby existuje tip.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS lobbies_guard_tips_visible ON public.lobbies;
CREATE TRIGGER lobbies_guard_tips_visible
  BEFORE UPDATE OF tips_visible ON public.lobbies
  FOR EACH ROW EXECUTE FUNCTION public.lobbies_guard_tips_visible();

CREATE OR REPLACE FUNCTION public.set_lobby_tips_visibility(
  lobby_id_param text,
  tips_visible_param boolean
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_player uuid := (SELECT public.current_player_id());
BEGIN
  IF v_player IS NULL THEN
    RAISE EXCEPTION 'Not authenticated.' USING ERRCODE = '28000';
  END IF;
  IF tips_visible_param IS NULL THEN
    RAISE EXCEPTION 'tips_visible_param is required.' USING ERRCODE = '22004';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.lobbies l WHERE l.id = lobby_id_param AND l.owner_id = v_player
  ) THEN
    RAISE EXCEPTION 'Only the lobby owner can change this setting.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.lobbies SET tips_visible = tips_visible_param WHERE id = lobby_id_param;
  RETURN tips_visible_param;
END;
$$;

REVOKE ALL ON FUNCTION public.set_lobby_tips_visibility(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_lobby_tips_visibility(text, boolean) TO authenticated;

-- SELECT politika: vlastní tipy vždy; cizí jen když je lobby viditelné
-- nebo zápas už je uzavřený. Administrátor vidí vše (beze změny).
DROP POLICY IF EXISTS "Predictions select policy" ON public.predictions;
CREATE POLICY "Predictions select policy" ON public.predictions
  FOR SELECT TO authenticated USING (
    is_admin()
    OR (
      is_lobby_member(lobby_id)
      AND (
        user_id = (SELECT current_player_id())
        OR EXISTS (
          SELECT 1 FROM public.lobbies l
          WHERE l.id = predictions.lobby_id AND l.tips_visible
        )
        OR EXISTS (
          SELECT 1 FROM public.matches m
          WHERE m.id = predictions.match_id AND now() >= m.lock_time_utc
        )
      )
    )
  );
