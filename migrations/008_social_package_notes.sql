-- ==============================================================================
-- ADNORA v2.7 — package notes for the social media tracker
-- Run once in Supabase → SQL Editor (safe to re-run). Run 006 first.
--
-- Free-text "other services / creatives included in the package" per client,
-- e.g. "1 brochure a month, website banner updates, festival greetings".
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.social_client_notes (
  client_id UUID PRIMARY KEY REFERENCES public.fin_clients(id) ON DELETE CASCADE,
  other_services TEXT,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.social_client_notes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Social team manages package notes" ON public.social_client_notes;
CREATE POLICY "Social team manages package notes" ON public.social_client_notes FOR ALL USING (public.is_social()) WITH CHECK (public.is_social());

DROP TRIGGER IF EXISTS set_timestamp_social_client_notes ON public.social_client_notes;
CREATE TRIGGER set_timestamp_social_client_notes BEFORE UPDATE ON public.social_client_notes FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
