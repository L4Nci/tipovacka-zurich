-- Interní úkolník (kanban) pro admina a Claude. Jen pro adminy, žádná veřejná data.
-- Claude zapisuje a komentuje přes SQL (service role), admin přes UI.

CREATE TABLE public.admin_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  status text NOT NULL DEFAULT 'idea'
    CHECK (status IN ('idea', 'parked', 'waiting', 'next', 'doing', 'done')),
  area text NOT NULL DEFAULT '' CHECK (char_length(area) <= 40),
  waiting_on text NOT NULL DEFAULT '' CHECK (char_length(waiting_on) <= 200),
  priority smallint NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 3),
  created_by text NOT NULL DEFAULT 'owner' CHECK (created_by IN ('owner', 'claude')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  done_at timestamptz
);

CREATE TABLE public.admin_task_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.admin_tasks(id) ON DELETE CASCADE,
  author text NOT NULL DEFAULT 'owner' CHECK (author IN ('owner', 'claude')),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX admin_task_comments_task_idx ON public.admin_task_comments (task_id, created_at);
CREATE INDEX admin_tasks_status_idx ON public.admin_tasks (status, priority, updated_at DESC);

CREATE OR REPLACE FUNCTION public.admin_tasks_touch()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.status = 'done' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'done') THEN
    NEW.done_at := now();
  ELSIF NEW.status <> 'done' THEN
    NEW.done_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_tasks_touch() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER admin_tasks_touch BEFORE INSERT OR UPDATE ON public.admin_tasks
  FOR EACH ROW EXECUTE FUNCTION public.admin_tasks_touch();

ALTER TABLE public.admin_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_task_comments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admin_tasks admin only" ON public.admin_tasks
  FOR ALL TO authenticated
  USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "admin_task_comments admin only" ON public.admin_task_comments
  FOR ALL TO authenticated
  USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

REVOKE ALL ON public.admin_tasks, public.admin_task_comments FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.admin_tasks, public.admin_task_comments TO authenticated;
