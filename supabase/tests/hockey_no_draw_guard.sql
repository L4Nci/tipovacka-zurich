-- Run after 20261207180000_hockey_no_draw_guard.sql. Everything ends in ROLLBACK.
BEGIN;
SELECT public.configure_clerk_identity_provider(
  'https://hnd-test.clerk.accounts.dev', ARRAY['http://localhost:3000']);
SELECT set_config('request.jwt.claims', jsonb_build_object('role','authenticated',
  'iss','https://hnd-test.clerk.accounts.dev','sub','user_hnd_a','sid','sess_hnd_a',
  'azp','http://localhost:3000')::text, true);
SET LOCAL ROLE authenticated;
SELECT set_config('hnd.a', public.bootstrap_my_account()->>'id', true);
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.sports(id,slug,name) VALUES('hndfoot','hndfoot','Rollback only');
INSERT INTO public.participants(id,sport_id,name,short_name) VALUES
  ('hndf-a','hndfoot','A','A'),('hndf-b','hndfoot','B','B');
INSERT INTO public.tournaments(id,sport_id,slug,name,status)
VALUES('hndfoot','hndfoot','hndfoot','Rollback only','active');
INSERT INTO public.matches(id,tournament_id,home_participant_id,away_participant_id,
  start_time_utc,lock_time_utc,status,stage) VALUES
 ('hndf-m1','hndfoot','hndf-a','hndf-b',now()+interval '1 day',now()+interval '1 day','scheduled','t');
INSERT INTO public.lobbies(id,name,owner_id,tournament_id,join_code,visibility)
VALUES ('hnd-l','L',current_setting('hnd.a')::uuid,'iihf-wc-2027','HND-L','private');
INSERT INTO public.lobby_members(lobby_id,user_id,role)
VALUES ('hnd-l',current_setting('hnd.a')::uuid,'member');
INSERT INTO public.lobby_tournaments(lobby_id,tournament_id,status)
VALUES ('hnd-l','iihf-wc-2027','active'),('hnd-l','hndfoot','active');

SELECT set_config('request.jwt.claims', jsonb_build_object('role','authenticated',
  'iss','https://hnd-test.clerk.accounts.dev','sub','user_hnd_a','sid','sess_hnd_a',
  'azp','http://localhost:3000')::text, true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  -- Hockey (provider_name IS NULL, like MS 2027): draw is blocked.
  BEGIN
    INSERT INTO public.predictions(user_id,lobby_id,match_id,predicted_home_score,predicted_away_score)
    VALUES (current_setting('hnd.a')::uuid,'hnd-l','iihf-wc-2027-g01',2,2);
    RAISE EXCEPTION 'hockey draw accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  -- A decisive tip is fine, and updating it to a draw is blocked.
  INSERT INTO public.predictions(user_id,lobby_id,match_id,predicted_home_score,predicted_away_score)
  VALUES (current_setting('hnd.a')::uuid,'hnd-l','iihf-wc-2027-g01',3,2);
  BEGIN
    UPDATE public.predictions SET predicted_home_score = 1, predicted_away_score = 1
    WHERE match_id = 'iihf-wc-2027-g01' AND lobby_id = 'hnd-l';
    RAISE EXCEPTION 'hockey draw update accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  -- Football keeps draws.
  INSERT INTO public.predictions(user_id,lobby_id,match_id,predicted_home_score,predicted_away_score)
  VALUES (current_setting('hnd.a')::uuid,'hnd-l','hndf-m1',1,1);
END $$;
RESET ROLE;
SELECT 'PASS' AS result;
ROLLBACK;
