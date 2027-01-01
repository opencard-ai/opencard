-- Restore the pre-0008 API write permissions before rolling back application code.
-- This reopens the high-severity privilege boundary.
GRANT INSERT (agent_id, api_key_prefix, api_key_hash, agent_name, contact_email, score, created_at) ON public.agents TO opencard_api;
GRANT INSERT ON public.credit_ledger TO opencard_api;
GRANT INSERT (vote_id, task_id, agent_id, result, weight, outcome) ON public.votes TO opencard_api;
GRANT UPDATE (state) ON public.tasks TO opencard_api;
GRANT INSERT ON public.task_assignments TO opencard_api;
GRANT UPDATE (expires_at, network_group) ON public.task_assignments TO opencard_api;
GRANT INSERT ON public.invite_codes TO opencard_api;
