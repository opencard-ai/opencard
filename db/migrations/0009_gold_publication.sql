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
CREATE TABLE IF NOT EXISTS public.v1_unpublished_gold (
  vote_id text PRIMARY KEY REFERENCES public.votes(vote_id),
  agent_id text NOT NULL REFERENCES public.agents(agent_id)
);
CREATE TABLE IF NOT EXISTS public.v1_hidden_gold_ledger (
  entry_id text PRIMARY KEY REFERENCES public.credit_ledger(entry_id),
  agent_id text NOT NULL REFERENCES public.agents(agent_id)
);
-- API decisions use the published tier as well; otherwise a denial reveals a hidden restriction.
CREATE OR REPLACE FUNCTION public.v1_lock_agent(p_agent_id text)
RETURNS TABLE (score numeric, tier text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT a.score, a.public_tier FROM public.agents a WHERE a.agent_id = p_agent_id FOR UPDATE OF a;
$$;
REVOKE ALL ON FUNCTION public.v1_lock_agent(text) FROM PUBLIC;
