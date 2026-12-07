-- UFC/MMA is built but hidden from new entry points (new lobby, add tournament,
-- public competitions) until the official launch. Existing lobbies, pilot data
-- and the MMA sync are unaffected. Turn the UI on with:
--   UPDATE public.app_feature_flags SET enabled = true WHERE key = 'mma_ui_enabled';
INSERT INTO public.app_feature_flags (key, enabled, is_public)
VALUES ('mma_ui_enabled', false, true)
ON CONFLICT (key) DO NOTHING;
