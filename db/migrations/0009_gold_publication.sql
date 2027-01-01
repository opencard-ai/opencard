-- Separate the public snapshot from settlement's authoritative internal state.
ALTER TABLE public.agents ADD COLUMN IF NOT EXISTS public_score numeric;
ALTER TABLE public.agents ADD COLUMN IF NOT EXISTS public_tier text;
ALTER TABLE public.agents ADD COLUMN IF NOT EXISTS public_gold_accuracy numeric;
ALTER TABLE public.agents ADD COLUMN IF NOT EXISTS public_tasks_completed integer;
UPDATE public.agents SET public_score=score, public_tier=tier, public_gold_accuracy=gold_accuracy,
  public_tasks_completed=tasks_completed WHERE public_score IS NULL;
ALTER TABLE public.agents ALTER COLUMN public_score SET DEFAULT 0.5;
ALTER TABLE public.agents ALTER COLUMN public_tier SET DEFAULT 'probation';
ALTER TABLE public.agents ALTER COLUMN public_tasks_completed SET DEFAULT 0;
ALTER TABLE public.agents ALTER COLUMN public_score SET NOT NULL;
ALTER TABLE public.agents ALTER COLUMN public_tier SET NOT NULL;
ALTER TABLE public.agents ALTER COLUMN public_tasks_completed SET NOT NULL;
ALTER TABLE public.agents ADD CONSTRAINT agents_public_score_check CHECK (public_score >= 0);
ALTER TABLE public.agents ADD CONSTRAINT agents_public_tier_check CHECK (public_tier IN ('probation','standard','trusted','restricted'));
ALTER TABLE public.agents ADD CONSTRAINT agents_public_gold_accuracy_check CHECK (public_gold_accuracy IS NULL OR public_gold_accuracy BETWEEN 0 AND 1);
ALTER TABLE public.agents ADD CONSTRAINT agents_public_tasks_completed_check CHECK (public_tasks_completed >= 0);
CREATE TABLE IF NOT EXISTS public.v1_unpublished_gold (
  vote_id text PRIMARY KEY REFERENCES public.votes(vote_id),
  agent_id text NOT NULL REFERENCES public.agents(agent_id)
);
CREATE TABLE IF NOT EXISTS public.v1_publication_epoch (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  published_week timestamp NOT NULL DEFAULT date_trunc('week', now() AT TIME ZONE 'UTC')
);
INSERT INTO public.v1_publication_epoch(singleton) VALUES(true) ON CONFLICT DO NOTHING;
REVOKE ALL ON public.v1_publication_epoch FROM PUBLIC;
-- Keep the score for old API instances until final grants replace this function.
-- Restriction gates use the internal tier immediately.
CREATE OR REPLACE FUNCTION public.v1_lock_agent(p_agent_id text)
RETURNS TABLE (score numeric, tier text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT a.score, a.tier FROM public.agents a WHERE a.agent_id = p_agent_id FOR UPDATE OF a;
$$;
REVOKE ALL ON FUNCTION public.v1_lock_agent(text) FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.v1_authenticate(p_key text)
RETURNS TABLE(agent_id text, agent_name text, tier text, score numeric, gold_accuracy numeric, tasks_completed integer)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT a.agent_id,a.agent_name,CASE WHEN a.tier='restricted' THEN a.tier ELSE a.public_tier END,
    a.public_score,a.public_gold_accuracy,a.public_tasks_completed FROM public.agents a
  WHERE a.api_key_prefix=left(p_key,21) AND public.v1_key_valid(a.agent_id,p_key);
$$;
REVOKE ALL ON FUNCTION public.v1_authenticate(text) FROM PUBLIC;
