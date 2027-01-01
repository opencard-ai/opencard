-- Additive grants: apply after migrations 0008/0009 and before deploying new code.
-- Existing direct write grants are deliberately retained at this stage.
GRANT SELECT ON public.v1_hidden_gold_ledger TO opencard_api;
GRANT EXECUTE ON FUNCTION public.v1_register_agent(text,text,text,text,text,text,text) TO opencard_api;
GRANT EXECUTE ON FUNCTION public.v1_charge_query(text,text,text,text) TO opencard_api;
GRANT EXECUTE ON FUNCTION public.v1_assign_task(text,text,text,timestamptz,text,text) TO opencard_api;
GRANT EXECUTE ON FUNCTION public.v1_submit_vote(text,text,text,jsonb,text,text) TO opencard_api;
GRANT EXECUTE ON FUNCTION public.v1_lock_task(text) TO opencard_api;

GRANT EXECUTE ON FUNCTION public.v1_authenticate(text) TO opencard_api;
GRANT EXECUTE ON FUNCTION public.v1_rotate_key(text,text,text,text) TO opencard_api;
