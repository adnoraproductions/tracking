-- ==============================================================================
-- ADNORA v2.6 — "Social media manager" employee role
-- Run once in Supabase → SQL Editor (safe to re-run). Run 006 first.
--
-- A social media manager is an employee (attendance, tasks, leaves as usual)
-- who also gets the Social Media tracker. Admins and project managers keep
-- their access too.
-- ==============================================================================
ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'social_manager';

-- Text comparison so this works in the same run as ADD VALUE above
CREATE OR REPLACE FUNCTION public.is_social()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role::text IN ('admin', 'manager', 'social_manager'))
      OR EXISTS (SELECT 1 FROM public.social_managers WHERE employee_id = auth.uid());
$$;
