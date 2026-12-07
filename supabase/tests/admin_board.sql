-- Run after 20261207160000_admin_board.sql. Everything ends in ROLLBACK.
BEGIN;
SELECT public.configure_clerk_identity_provider(
  'https://board-test.clerk.accounts.dev', ARRAY['http://localhost:3000']);
SELECT set_config('request.jwt.claims', jsonb_build_object('role','authenticated',
  'iss','https://board-test.clerk.accounts.dev','sub','user_board_a','sid','sess_board_a',
  'azp','http://localhost:3000')::text, true);
SET LOCAL ROLE authenticated;
SELECT set_config('board.a', public.bootstrap_my_account()->>'id', true);
RESET ROLE;
SELECT set_config('request.jwt.claims', jsonb_build_object('role','authenticated',
  'iss','https://board-test.clerk.accounts.dev','sub','user_board_b','sid','sess_board_b',
  'azp','http://localhost:3000')::text, true);
SET LOCAL ROLE authenticated;
SELECT set_config('board.b', public.bootstrap_my_account()->>'id', true);
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE public.profiles SET role = 'admin' WHERE id = current_setting('board.a')::uuid;
INSERT INTO public.admin_tasks(title, status, created_by) VALUES ('seed', 'idea', 'claude');

DO $$
DECLARE v_id uuid; v_n integer;
BEGIN
  -- Non-admin b: sees nothing, cannot write.
  PERFORM set_config('request.jwt.claims', jsonb_build_object('role','authenticated',
    'iss','https://board-test.clerk.accounts.dev','sub','user_board_b','sid','sess_board_b',
    'azp','http://localhost:3000')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM public.admin_tasks;
  IF v_n <> 0 THEN RAISE EXCEPTION 'non-admin sees % tasks', v_n; END IF;
  BEGIN
    INSERT INTO public.admin_tasks(title) VALUES ('x');
    RAISE EXCEPTION 'non-admin insert allowed';
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN NULL; END;
  RESET ROLE;

  -- anon denied.
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM count(*) FROM public.admin_tasks;
    RAISE EXCEPTION 'anon read allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;

  -- Admin a: full cycle, done_at is managed by the trigger.
  PERFORM set_config('request.jwt.claims', jsonb_build_object('role','authenticated',
    'iss','https://board-test.clerk.accounts.dev','sub','user_board_a','sid','sess_board_a',
    'azp','http://localhost:3000')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM public.admin_tasks;
  IF v_n <> 1 THEN RAISE EXCEPTION 'admin sees % tasks', v_n; END IF;
  INSERT INTO public.admin_tasks(title) VALUES ('new') RETURNING id INTO v_id;
  INSERT INTO public.admin_task_comments(task_id, body) VALUES (v_id, 'komentář');
  UPDATE public.admin_tasks SET status = 'done' WHERE id = v_id;
  IF (SELECT done_at FROM public.admin_tasks WHERE id = v_id) IS NULL THEN
    RAISE EXCEPTION 'done_at not set'; END IF;
  UPDATE public.admin_tasks SET status = 'next' WHERE id = v_id;
  IF (SELECT done_at FROM public.admin_tasks WHERE id = v_id) IS NOT NULL THEN
    RAISE EXCEPTION 'done_at not cleared'; END IF;
  BEGIN
    UPDATE public.admin_tasks SET status = 'bogus' WHERE id = v_id;
    RAISE EXCEPTION 'bad status accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  RESET ROLE;
END $$;
ROLLBACK;
