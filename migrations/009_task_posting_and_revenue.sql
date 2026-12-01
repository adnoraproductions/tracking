-- ==============================================================================
-- ADNORA v2.8 — post tasks to clients, bill them to the employee who made them
-- Run once in Supabase → SQL Editor (safe to re-run). Run 006–008 first.
--
-- * Admin sets a price per creative for each client (social_client_rates, admin only).
-- * Task categories are marked as design / video (which ones can be posted).
-- * Employees pick the client for each task (daily_tasks.client_id).
-- * The social media manager posts approved tasks; each task can be posted once.
-- * The database records who made it and the amount in social_post_billing
--   (admin only). Social media managers never see prices or amounts.
-- ==============================================================================

-- 1. Which task categories are postable creatives
ALTER TABLE public.task_categories ADD COLUMN IF NOT EXISTS creative_kind TEXT;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'task_categories_creative_kind_check') THEN
    ALTER TABLE public.task_categories ADD CONSTRAINT task_categories_creative_kind_check CHECK (creative_kind IN ('design', 'video'));
  END IF;
END $$;
UPDATE public.task_categories SET creative_kind = 'design' WHERE creative_kind IS NULL AND name IN ('Poster Design', 'Logo Design');
UPDATE public.task_categories SET creative_kind = 'video' WHERE creative_kind IS NULL AND name IN ('Video Editing');

-- 2. Tasks are linked to a client
ALTER TABLE public.daily_tasks ADD COLUMN IF NOT EXISTS client_id UUID REFERENCES public.fin_clients(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_daily_tasks_client ON public.daily_tasks (client_id);

-- Client names for everyone signed in (no fees, no finance data)
CREATE OR REPLACE FUNCTION public.client_directory()
RETURNS TABLE (id UUID, name TEXT, client_type TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  RETURN QUERY SELECT c.id, c.name, c.client_type FROM public.fin_clients c WHERE c.is_active ORDER BY c.name;
END;
$$;

-- 3. Price per creative, per client (admin only)
CREATE TABLE IF NOT EXISTS public.social_client_rates (
  client_id UUID NOT NULL REFERENCES public.fin_clients(id) ON DELETE CASCADE,
  type_id UUID NOT NULL REFERENCES public.social_content_types(id) ON DELETE CASCADE,
  rate NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (rate >= 0),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (client_id, type_id)
);

-- 4. Posting log ← task link (snapshot of title + who made it, for the social team's view)
ALTER TABLE public.social_logs ADD COLUMN IF NOT EXISTS task_id UUID REFERENCES public.daily_tasks(id) ON DELETE SET NULL;
ALTER TABLE public.social_logs ADD COLUMN IF NOT EXISTS task_title TEXT;
ALTER TABLE public.social_logs ADD COLUMN IF NOT EXISTS made_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;
ALTER TABLE public.social_logs ADD COLUMN IF NOT EXISTS made_by_name TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_social_logs_task_once ON public.social_logs (task_id) WHERE task_id IS NOT NULL;

-- 5. Billing (admin only) — one row per posted task
CREATE TABLE IF NOT EXISTS public.social_post_billing (
  log_id UUID PRIMARY KEY REFERENCES public.social_logs(id) ON DELETE CASCADE,
  task_id UUID REFERENCES public.daily_tasks(id) ON DELETE SET NULL,
  employee_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  client_id UUID REFERENCES public.fin_clients(id) ON DELETE CASCADE,
  type_id UUID REFERENCES public.social_content_types(id) ON DELETE SET NULL,
  posted_on DATE NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  rate NUMERIC(12,2) NOT NULL DEFAULT 0,
  amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_social_post_billing_emp_date ON public.social_post_billing (employee_id, posted_on);

-- Validate a task-linked post and fill in who made it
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

  SELECT dt.id, dt.status, dt.title, dt.quantity, dt.employee_id, tc.creative_kind, p.full_name
    INTO t
    FROM public.daily_tasks dt
    JOIN public.task_categories tc ON tc.id = dt.category_id
    LEFT JOIN public.profiles p ON p.id = dt.employee_id
   WHERE dt.id = NEW.task_id;

  IF NOT FOUND THEN RAISE EXCEPTION 'Task not found'; END IF;
  IF t.status <> 'approved' THEN RAISE EXCEPTION 'Only approved tasks can be posted'; END IF;
  IF t.creative_kind IS NULL THEN RAISE EXCEPTION 'This task category is not a postable design or video'; END IF;
  IF NEW.stage <> 'posted' THEN RAISE EXCEPTION 'Tasks can only be added as posted'; END IF;

  SELECT kind INTO v_type_kind FROM public.social_content_types WHERE id = NEW.type_id;
  IF v_type_kind IN ('design', 'video') AND v_type_kind <> t.creative_kind THEN
    RAISE EXCEPTION 'This task is a %, choose a % content type', t.creative_kind, t.creative_kind;
  END IF;

  NEW.quantity := t.quantity;          -- a task posts everything it contains
  NEW.task_title := t.title;
  NEW.made_by := t.employee_id;
  NEW.made_by_name := t.full_name;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_social_logs_task_guard ON public.social_logs;
CREATE TRIGGER trg_social_logs_task_guard BEFORE INSERT OR UPDATE ON public.social_logs
  FOR EACH ROW EXECUTE FUNCTION public.social_logs_task_guard();

-- Keep billing in step with the posting log (amount = client's price × quantity)
CREATE OR REPLACE FUNCTION public.social_logs_billing_sync()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_rate NUMERIC(12,2);
BEGIN
  IF NEW.task_id IS NULL OR NEW.stage <> 'posted' THEN
    DELETE FROM public.social_post_billing WHERE log_id = NEW.id;
    RETURN NEW;
  END IF;

  SELECT r.rate INTO v_rate FROM public.social_client_rates r WHERE r.client_id = NEW.client_id AND r.type_id = NEW.type_id;
  v_rate := COALESCE(v_rate, 0);

  INSERT INTO public.social_post_billing (log_id, task_id, employee_id, client_id, type_id, posted_on, quantity, rate, amount)
  VALUES (NEW.id, NEW.task_id, NEW.made_by, NEW.client_id, NEW.type_id, NEW.log_date, NEW.quantity, v_rate, v_rate * NEW.quantity)
  ON CONFLICT (log_id) DO UPDATE SET
    task_id = EXCLUDED.task_id, employee_id = EXCLUDED.employee_id, client_id = EXCLUDED.client_id,
    type_id = EXCLUDED.type_id, posted_on = EXCLUDED.posted_on, quantity = EXCLUDED.quantity,
    rate = EXCLUDED.rate, amount = EXCLUDED.amount, updated_at = NOW();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_social_logs_billing_sync ON public.social_logs;
CREATE TRIGGER trg_social_logs_billing_sync AFTER INSERT OR UPDATE ON public.social_logs
  FOR EACH ROW EXECUTE FUNCTION public.social_logs_billing_sync();

-- 6. Task picker for the social team: approved, postable, not yet posted, in a month
--    (if you re-run this file after 010, run 010 again afterwards)
DROP FUNCTION IF EXISTS public.social_postable_tasks(DATE, TEXT);
CREATE OR REPLACE FUNCTION public.social_postable_tasks(p_month DATE, p_kind TEXT)
RETURNS TABLE (
  id UUID, task_date DATE, title TEXT, quantity INTEGER, category TEXT,
  client_id UUID, client_name TEXT, employee_id UUID, employee_name TEXT, link TEXT
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_social() THEN RAISE EXCEPTION 'You do not have access to the social media tracker'; END IF;
  RETURN QUERY
    SELECT dt.id, dt.task_date, dt.title, dt.quantity, tc.name,
           dt.client_id, COALESCE(fc.name, dt.client_name), dt.employee_id, pr.full_name, dt.link
      FROM public.daily_tasks dt
      JOIN public.task_categories tc ON tc.id = dt.category_id
      LEFT JOIN public.fin_clients fc ON fc.id = dt.client_id
      LEFT JOIN public.profiles pr ON pr.id = dt.employee_id
     WHERE dt.status = 'approved'
       AND tc.creative_kind = p_kind
       AND dt.task_date >= date_trunc('month', p_month)::date
       AND dt.task_date < (date_trunc('month', p_month) + INTERVAL '1 month')::date
       AND NOT EXISTS (SELECT 1 FROM public.social_logs l WHERE l.task_id = dt.id)
     ORDER BY dt.task_date DESC, dt.created_at DESC;
END;
$$;

-- 7. Admin: re-price a month's posts with the current client prices
CREATE OR REPLACE FUNCTION public.social_reprice_month(p_month DATE)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_count INTEGER;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Only admins can re-price'; END IF;
  UPDATE public.social_post_billing b
     SET rate = COALESCE((SELECT r.rate FROM public.social_client_rates r WHERE r.client_id = b.client_id AND r.type_id = b.type_id), 0),
         amount = COALESCE((SELECT r.rate FROM public.social_client_rates r WHERE r.client_id = b.client_id AND r.type_id = b.type_id), 0) * b.quantity,
         updated_at = NOW()
   WHERE b.posted_on >= date_trunc('month', p_month)::date
     AND b.posted_on < (date_trunc('month', p_month) + INTERVAL '1 month')::date;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- 8. Access
ALTER TABLE public.social_client_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_post_billing ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins only" ON public.social_client_rates;
CREATE POLICY "Admins only" ON public.social_client_rates FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Billing is written only by the trigger; admins can read it
DROP POLICY IF EXISTS "Admins read billing" ON public.social_post_billing;
CREATE POLICY "Admins read billing" ON public.social_post_billing FOR SELECT USING (public.is_admin());

-- Social managers may not edit the task link, who made it, or its snapshot directly
CREATE OR REPLACE FUNCTION public.social_logs_protect_task()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    IF NEW.task_id IS DISTINCT FROM OLD.task_id OR NEW.client_id IS DISTINCT FROM OLD.client_id OR NEW.type_id IS DISTINCT FROM OLD.type_id THEN
      IF OLD.task_id IS NOT NULL THEN
        RAISE EXCEPTION 'Remove the posted task and post it again instead of editing it';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_social_logs_protect_task ON public.social_logs;
CREATE TRIGGER trg_social_logs_protect_task BEFORE UPDATE ON public.social_logs
  FOR EACH ROW EXECUTE FUNCTION public.social_logs_protect_task();

GRANT EXECUTE ON FUNCTION public.client_directory() TO authenticated;
GRANT EXECUTE ON FUNCTION public.social_postable_tasks(DATE, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.social_reprice_month(DATE) TO authenticated;
