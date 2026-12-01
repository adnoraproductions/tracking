-- ==============================================================================
-- ADNORA v2.5 — Social media posting tracker
-- Run once in Supabase → SQL Editor (safe to re-run). Adds new tables only.
--
-- Per client: a monthly package (e.g. 12 posters, 8 videos) and a log of every
-- creative created / posted. Remaining, extra (beyond package) and "in stock"
-- (created but not posted) are calculated from these.
--
-- Access: admins, project managers, and people listed in social_managers.
-- Social managers see client NAMES only (through social_clients()), never fees.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.social_content_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'design' CHECK (kind IN ('design', 'video', 'other')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO public.social_content_types (name, kind, sort_order) VALUES
  ('Poster', 'design', 1),
  ('Video / Reel', 'video', 2),
  ('Carousel', 'design', 3),
  ('Story', 'design', 4),
  ('Other creative', 'other', 5)
ON CONFLICT (name) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.social_managers (
  employee_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION public.is_social()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role::text IN ('admin', 'manager'))
      OR EXISTS (SELECT 1 FROM public.social_managers WHERE employee_id = auth.uid());
$$;

-- Monthly package per client per content type
CREATE TABLE IF NOT EXISTS public.social_packages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.fin_clients(id) ON DELETE CASCADE,
  type_id UUID NOT NULL REFERENCES public.social_content_types(id) ON DELETE CASCADE,
  monthly_quota INTEGER NOT NULL DEFAULT 0 CHECK (monthly_quota >= 0),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (client_id, type_id)
);

-- Every creative created / posted
CREATE TABLE IF NOT EXISTS public.social_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.fin_clients(id) ON DELETE CASCADE,
  type_id UUID NOT NULL REFERENCES public.social_content_types(id) ON DELETE RESTRICT,
  log_date DATE NOT NULL DEFAULT CURRENT_DATE,
  stage TEXT NOT NULL CHECK (stage IN ('created', 'posted')),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 100),
  platform TEXT,
  link TEXT,
  note TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_social_logs_client_date ON public.social_logs (client_id, log_date);

-- Client names for the social team without exposing finance columns
CREATE OR REPLACE FUNCTION public.social_clients()
RETURNS TABLE (id UUID, name TEXT, client_type TEXT, is_active BOOLEAN, services TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_social() THEN
    RAISE EXCEPTION 'You do not have access to the social media tracker';
  END IF;
  RETURN QUERY
    SELECT c.id, c.name, c.client_type, c.is_active, c.services
    FROM public.fin_clients c
    ORDER BY c.name;
END;
$$;

ALTER TABLE public.social_content_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_managers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone reads content types" ON public.social_content_types;
CREATE POLICY "Anyone reads content types" ON public.social_content_types FOR SELECT USING (auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "Admins manage content types" ON public.social_content_types;
CREATE POLICY "Admins manage content types" ON public.social_content_types FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Social team reads managers" ON public.social_managers;
CREATE POLICY "Social team reads managers" ON public.social_managers FOR SELECT USING (employee_id = auth.uid() OR public.is_social());
DROP POLICY IF EXISTS "Admins manage social managers" ON public.social_managers;
CREATE POLICY "Admins manage social managers" ON public.social_managers FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Social team manages packages" ON public.social_packages;
CREATE POLICY "Social team manages packages" ON public.social_packages FOR ALL USING (public.is_social()) WITH CHECK (public.is_social());

DROP POLICY IF EXISTS "Social team manages logs" ON public.social_logs;
CREATE POLICY "Social team manages logs" ON public.social_logs FOR ALL USING (public.is_social()) WITH CHECK (public.is_social());

GRANT EXECUTE ON FUNCTION public.is_social() TO authenticated;
GRANT EXECUTE ON FUNCTION public.social_clients() TO authenticated;
