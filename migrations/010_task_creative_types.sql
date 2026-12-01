-- ==============================================================================
-- ADNORA v2.9 — tasks carry their creative type and client; corrections link
-- to the original task; the social tracker counts "created" from tasks.
-- Run once in Supabase → SQL Editor (safe to re-run). Run 006–009 first.
-- ==============================================================================

-- 1. Which team sees each task category (designers / video team / everyone)
ALTER TABLE public.task_categories ADD COLUMN IF NOT EXISTS team TEXT NOT NULL DEFAULT 'all';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'task_categories_team_check') THEN
    ALTER TABLE public.task_categories ADD CONSTRAINT task_categories_team_check CHECK (team IN ('design', 'video', 'all'));
  END IF;
END $$;
UPDATE public.task_categories SET team = 'design' WHERE team = 'all' AND name IN ('Poster Design', 'Logo Design');
UPDATE public.task_categories SET team = 'video'  WHERE team = 'all' AND name IN ('Video Editing', 'Shooting');

-- 2. Task details: creative type (+ custom name for "other"), and the task a correction belongs to
ALTER TABLE public.daily_tasks ADD COLUMN IF NOT EXISTS content_type_id UUID REFERENCES public.social_content_types(id) ON DELETE SET NULL;
ALTER TABLE public.daily_tasks ADD COLUMN IF NOT EXISTS custom_label TEXT;
ALTER TABLE public.daily_tasks ADD COLUMN IF NOT EXISTS parent_task_id UUID REFERENCES public.daily_tasks(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_daily_tasks_parent ON public.daily_tasks (parent_task_id);

-- Rules checked whenever an employee adds or edits their own task
CREATE OR REPLACE FUNCTION public.daily_tasks_creative_check()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c RECORD;
  v_type_kind TEXT;
  p RECORD;
BEGIN
  -- managers approving / editing older tasks are not blocked
  IF auth.uid() IS NULL OR public.is_manager() THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.status NOT IN ('draft', 'pending') THEN RETURN NEW; END IF;

  SELECT creative_kind, is_minor, name INTO c FROM public.task_categories WHERE id = NEW.category_id;

  IF c.is_minor THEN
    -- a correction belongs to an earlier task of the same person
    IF NEW.parent_task_id IS NULL THEN
      RAISE EXCEPTION 'Choose which of your tasks this correction is for';
    END IF;
    SELECT dt.employee_id, dt.client_id, dt.client_name, tc.is_minor AS parent_minor
      INTO p
      FROM public.daily_tasks dt JOIN public.task_categories tc ON tc.id = dt.category_id
     WHERE dt.id = NEW.parent_task_id;
    IF NOT FOUND OR p.employee_id <> NEW.employee_id THEN
      RAISE EXCEPTION 'A correction must be for one of your own tasks';
    END IF;
    IF p.parent_minor THEN
      RAISE EXCEPTION 'Choose the original task, not another correction';
    END IF;
    NEW.client_id := p.client_id;
    NEW.client_name := p.client_name;
    NEW.content_type_id := NULL;
    NEW.custom_label := NULL;
    RETURN NEW;
  END IF;

  NEW.parent_task_id := NULL;

  IF c.creative_kind IS NOT NULL THEN
    IF NEW.client_id IS NULL THEN
      RAISE EXCEPTION 'Choose the client for this %', c.creative_kind;
    END IF;
    IF NEW.content_type_id IS NULL THEN
      RAISE EXCEPTION 'Choose what you made (poster, story, video…)';
    END IF;
    SELECT kind INTO v_type_kind FROM public.social_content_types WHERE id = NEW.content_type_id;
    IF v_type_kind IN ('design', 'video') AND v_type_kind <> c.creative_kind THEN
      RAISE EXCEPTION 'A % task must be a % creative type', c.name, c.creative_kind;
    END IF;
    IF v_type_kind = 'other' AND COALESCE(trim(NEW.custom_label), '') = '' THEN
      RAISE EXCEPTION 'Write what the other creative is (e.g. brochure)';
    END IF;
    IF v_type_kind <> 'other' THEN NEW.custom_label := NULL; END IF;
  ELSE
    NEW.content_type_id := NULL;
    NEW.custom_label := NULL;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_daily_tasks_creative_check ON public.daily_tasks;
CREATE TRIGGER trg_daily_tasks_creative_check BEFORE INSERT OR UPDATE ON public.daily_tasks
  FOR EACH ROW EXECUTE FUNCTION public.daily_tasks_creative_check();

-- 3. Default creative type per kind (for tasks saved before this update)
CREATE OR REPLACE FUNCTION public.default_content_type(p_kind TEXT)
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM public.social_content_types WHERE kind = p_kind AND is_active ORDER BY sort_order, name LIMIT 1;
$$;

-- 4. Posting a task uses the task's own creative type
CREATE OR REPLACE FUNCTION public.social_logs_task_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t RECORD;
  v_type_kind TEXT;
BEGIN
  IF NEW.task_id IS NULL THEN
    NEW.task_title := NULL; NEW.made_by := NULL; NEW.made_by_name := NULL;
    RETURN NEW;
  END IF;

  SELECT dt.id, dt.status, dt.title, dt.quantity, dt.employee_id, dt.content_type_id, dt.custom_label,
         tc.creative_kind, p.full_name
    INTO t
    FROM public.daily_tasks dt
    JOIN public.task_categories tc ON tc.id = dt.category_id
    LEFT JOIN public.profiles p ON p.id = dt.employee_id
   WHERE dt.id = NEW.task_id;

  IF NOT FOUND THEN RAISE EXCEPTION 'Task not found'; END IF;
  IF t.status <> 'approved' THEN RAISE EXCEPTION 'Only approved tasks can be posted'; END IF;
  IF t.creative_kind IS NULL THEN RAISE EXCEPTION 'This task category is not a postable design or video'; END IF;
  IF NEW.stage <> 'posted' THEN RAISE EXCEPTION 'Tasks can only be added as posted'; END IF;

  IF t.content_type_id IS NOT NULL THEN
    NEW.type_id := t.content_type_id;   -- the creative type the employee chose
  END IF;

  SELECT kind INTO v_type_kind FROM public.social_content_types WHERE id = NEW.type_id;
  IF v_type_kind IN ('design', 'video') AND v_type_kind <> t.creative_kind THEN
    RAISE EXCEPTION 'This task is a %, choose a % content type', t.creative_kind, t.creative_kind;
  END IF;

  NEW.quantity := t.quantity;
  NEW.task_title := COALESCE(NULLIF(t.custom_label, ''), t.title);
  IF t.custom_label IS NOT NULL THEN NEW.note := t.custom_label; END IF;
  NEW.made_by := t.employee_id;
  NEW.made_by_name := t.full_name;
  RETURN NEW;
END;
$$;

-- 5. Task picker returns each task's creative type
DROP FUNCTION IF EXISTS public.social_postable_tasks(DATE, TEXT);
CREATE OR REPLACE FUNCTION public.social_postable_tasks(p_month DATE, p_kind TEXT)
RETURNS TABLE (
  id UUID, task_date DATE, title TEXT, quantity INTEGER, category TEXT,
  client_id UUID, client_name TEXT, employee_id UUID, employee_name TEXT, link TEXT,
  type_id UUID, type_name TEXT, custom_label TEXT
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_social() THEN RAISE EXCEPTION 'You do not have access to the social media tracker'; END IF;
  RETURN QUERY
    SELECT dt.id, dt.task_date, dt.title, dt.quantity, tc.name,
           dt.client_id, COALESCE(fc.name, dt.client_name), dt.employee_id, pr.full_name, dt.link,
           ct.id, ct.name, dt.custom_label
      FROM public.daily_tasks dt
      JOIN public.task_categories tc ON tc.id = dt.category_id
      LEFT JOIN public.fin_clients fc ON fc.id = dt.client_id
      LEFT JOIN public.profiles pr ON pr.id = dt.employee_id
      LEFT JOIN public.social_content_types ct ON ct.id = COALESCE(dt.content_type_id, public.default_content_type(tc.creative_kind))
     WHERE dt.status = 'approved'
       AND tc.creative_kind = p_kind
       AND dt.task_date >= date_trunc('month', p_month)::date
       AND dt.task_date < (date_trunc('month', p_month) + INTERVAL '1 month')::date
       AND NOT EXISTS (SELECT 1 FROM public.social_logs l WHERE l.task_id = dt.id)
     ORDER BY dt.task_date DESC, dt.created_at DESC;
END;
$$;

-- 6. "Created" per client per creative type, straight from tasks
CREATE OR REPLACE FUNCTION public.social_task_created(p_month DATE)
RETURNS TABLE (client_id UUID, type_id UUID, approved_qty BIGINT, pending_qty BIGINT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_social() THEN RAISE EXCEPTION 'You do not have access to the social media tracker'; END IF;
  RETURN QUERY
    SELECT dt.client_id,
           COALESCE(dt.content_type_id, public.default_content_type(tc.creative_kind)) AS type_id,
           COALESCE(SUM(dt.quantity) FILTER (WHERE dt.status = 'approved'), 0),
           COALESCE(SUM(dt.quantity) FILTER (WHERE dt.status = 'pending'), 0)
      FROM public.daily_tasks dt
      JOIN public.task_categories tc ON tc.id = dt.category_id
     WHERE dt.client_id IS NOT NULL
       AND tc.creative_kind IS NOT NULL
       AND dt.status IN ('approved', 'pending')
       AND dt.task_date >= date_trunc('month', p_month)::date
       AND dt.task_date < (date_trunc('month', p_month) + INTERVAL '1 month')::date
     GROUP BY 1, 2;
END;
$$;

GRANT EXECUTE ON FUNCTION public.default_content_type(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.social_postable_tasks(DATE, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.social_task_created(DATE) TO authenticated;
