-- Run after 20261207100000_lobby_tips_visibility.sql. Trusted claims emulate
-- verified requests (no cryptographic JWT test). Everything ends in ROLLBACK.
BEGIN;
SET LOCAL lock_timeout = '3s';
SELECT public.configure_clerk_identity_provider(
  'https://tipsvis-test.clerk.accounts.dev', ARRAY['http://localhost:3000']);

-- Three identities: a = owner, b = member, c = outsider.
SELECT set_config('request.jwt.claims', jsonb_build_object('role','authenticated',
  'iss','https://tipsvis-test.clerk.accounts.dev','sub','user_tipsvis_a','sid','sess_tipsvis_a',
  'azp','http://localhost:3000')::text, true);
SET LOCAL ROLE authenticated;
SELECT set_config('tipsvis.a', public.bootstrap_my_account()->>'id', true);
RESET ROLE;
SELECT set_config('request.jwt.claims', jsonb_build_object('role','authenticated',
  'iss','https://tipsvis-test.clerk.accounts.dev','sub','user_tipsvis_b','sid','sess_tipsvis_b',
  'azp','http://localhost:3000')::text, true);
SET LOCAL ROLE authenticated;
SELECT set_config('tipsvis.b', public.bootstrap_my_account()->>'id', true);
RESET ROLE;
SELECT set_config('request.jwt.claims', jsonb_build_object('role','authenticated',
  'iss','https://tipsvis-test.clerk.accounts.dev','sub','user_tipsvis_c','sid','sess_tipsvis_c',
  'azp','http://localhost:3000')::text, true);
SET LOCAL ROLE authenticated;
SELECT set_config('tipsvis.c', public.bootstrap_my_account()->>'id', true);
RESET ROLE;

-- Fixture (as service role): open match m1, match m2 that is locked later.
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.sports(id,slug,name) VALUES('tipsvis','tipsvis','Rollback only');
INSERT INTO public.participants(id,sport_id,name,short_name) VALUES
  ('tipsvis-a','tipsvis','A','A'),('tipsvis-b','tipsvis','B','B');
INSERT INTO public.tournaments(id,sport_id,slug,name,status)
VALUES('tipsvis','tipsvis','tipsvis','Rollback only','active');
INSERT INTO public.matches(id,tournament_id,home_participant_id,away_participant_id,
  start_time_utc,lock_time_utc,status,stage) VALUES
 ('tipsvis-m1','tipsvis','tipsvis-a','tipsvis-b',now()+interval '1 day',now()+interval '1 day','scheduled','t'),
 ('tipsvis-m2','tipsvis','tipsvis-a','tipsvis-b',now()+interval '1 day',now()+interval '1 day','scheduled','t');
INSERT INTO public.lobbies(id,name,owner_id,tournament_id,join_code,visibility,tips_visible) VALUES
 ('tipsvis-vis','Visible',current_setting('tipsvis.a')::uuid,'tipsvis','TIPSVIS-VIS','private',true),
 ('tipsvis-hid','Hidden', current_setting('tipsvis.a')::uuid,'tipsvis','TIPSVIS-HID','private',false),
 ('tipsvis-empty','Empty',current_setting('tipsvis.a')::uuid,'tipsvis','TIPSVIS-EMPTY','private',true);
INSERT INTO public.lobby_members(lobby_id,user_id,role)
SELECT l, u, r FROM (VALUES
 ('tipsvis-vis',current_setting('tipsvis.a')::uuid,'member'),('tipsvis-vis',current_setting('tipsvis.b')::uuid,'member'),
 ('tipsvis-hid',current_setting('tipsvis.a')::uuid,'member'),('tipsvis-hid',current_setting('tipsvis.b')::uuid,'member'),
 ('tipsvis-empty',current_setting('tipsvis.a')::uuid,'member'),('tipsvis-empty',current_setting('tipsvis.b')::uuid,'member')) v(l,u,r);
INSERT INTO public.lobby_tournaments(lobby_id,tournament_id,status)
SELECT l,'tipsvis','active' FROM (VALUES ('tipsvis-vis'),('tipsvis-hid'),('tipsvis-empty')) v(l);
INSERT INTO public.predictions(user_id,lobby_id,match_id,predicted_home_score,predicted_away_score)
SELECT u, l, m, 1, 0
FROM (VALUES (current_setting('tipsvis.a')::uuid),(current_setting('tipsvis.b')::uuid)) us(u),
     (VALUES ('tipsvis-vis'),('tipsvis-hid')) ls(l),
     (VALUES ('tipsvis-m1'),('tipsvis-m2')) ms(m);
-- m2 closes: lock moves to the past after the tips exist.
UPDATE public.matches SET lock_time_utc = now() - interval '1 hour',
  start_time_utc = now() - interval '1 hour' WHERE id = 'tipsvis-m2';

-- b (member): visible lobby shows everyone; hidden lobby hides others until lock.
SELECT set_config('request.jwt.claims', jsonb_build_object('role','authenticated',
  'iss','https://tipsvis-test.clerk.accounts.dev','sub','user_tipsvis_b','sid','sess_tipsvis_b',
  'azp','http://localhost:3000')::text, true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public.predictions WHERE lobby_id='tipsvis-vis' AND match_id='tipsvis-m1';
  IF n <> 2 THEN RAISE EXCEPTION 'Visible lobby should show all tips on open match, got %', n; END IF;

  SELECT count(*) INTO n FROM public.predictions WHERE lobby_id='tipsvis-hid' AND match_id='tipsvis-m1';
  IF n <> 1 THEN RAISE EXCEPTION 'Hidden lobby leaked others tips before lock, got %', n; END IF;
  IF EXISTS (SELECT 1 FROM public.predictions WHERE lobby_id='tipsvis-hid' AND match_id='tipsvis-m1'
             AND user_id IS DISTINCT FROM public.current_player_id()) THEN
    RAISE EXCEPTION 'Hidden lobby returned a foreign tip on an open match';
  END IF;

  SELECT count(*) INTO n FROM public.predictions WHERE lobby_id='tipsvis-hid' AND match_id='tipsvis-m2';
  IF n <> 2 THEN RAISE EXCEPTION 'Hidden lobby should reveal tips after lock, got %', n; END IF;

  -- Non-owner cannot change the setting; direct column update is denied.
  BEGIN
    PERFORM public.set_lobby_tips_visibility('tipsvis-empty', false);
    RAISE EXCEPTION 'Non-owner changed tips visibility';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- c (outsider): nothing in any lobby.
SELECT set_config('request.jwt.claims', jsonb_build_object('role','authenticated',
  'iss','https://tipsvis-test.clerk.accounts.dev','sub','user_tipsvis_c','sid','sess_tipsvis_c',
  'azp','http://localhost:3000')::text, true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.predictions WHERE lobby_id LIKE 'tipsvis-%') THEN
    RAISE EXCEPTION 'Outsider can read lobby tips';
  END IF;
END $$;
RESET ROLE;

-- a (owner): can toggle while empty, not after tips exist, no direct UPDATE.
SELECT set_config('request.jwt.claims', jsonb_build_object('role','authenticated',
  'iss','https://tipsvis-test.clerk.accounts.dev','sub','user_tipsvis_a','sid','sess_tipsvis_a',
  'azp','http://localhost:3000')::text, true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE v_result boolean;
BEGIN
  v_result := public.set_lobby_tips_visibility('tipsvis-empty', false);
  -- Separate statement: the RPC's UPDATE is not visible inside the same expression.
  IF v_result IS DISTINCT FROM false
     OR (SELECT tips_visible FROM public.lobbies WHERE id='tipsvis-empty') THEN
    RAISE EXCEPTION 'Owner could not set visibility on an empty lobby';
  END IF;
  BEGIN
    PERFORM public.set_lobby_tips_visibility('tipsvis-hid', true);
    RAISE EXCEPTION 'Visibility changed after tips existed';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE public.lobbies SET tips_visible = false WHERE id = 'tipsvis-vis';
    RAISE EXCEPTION 'Direct column update was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- anon cannot call the RPC.
SET LOCAL ROLE anon;
DO $$ BEGIN
  BEGIN
    PERFORM public.set_lobby_tips_visibility('tipsvis-empty', true);
    RAISE EXCEPTION 'anon called set_lobby_tips_visibility';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK;
