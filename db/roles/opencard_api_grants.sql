-- Least-privilege grants for the web app role `opencard_api` (NOT owner; created separately with a
-- generated password that is never committed). Apply after the scoped-write API is deployed.
-- Re-run after compatible later migrations; do not use for the additive rollout step. Idempotent.
-- The API role can never read gold answers, scoring config or migration state, and can never
-- TRUNCATE or DELETE anything.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM opencard_api;
REVOKE SELECT (api_key_hash) ON agents FROM opencard_api;
REVOKE CREATE ON SCHEMA public FROM opencard_api;
GRANT USAGE ON SCHEMA public TO opencard_api;

GRANT SELECT (agent_id,agent_name,contact_email,tier,score,gold_accuracy,tasks_completed,created_at,api_key_prefix,revoked_at,expires_at,public_score,public_tier,public_gold_accuracy,public_tasks_completed) ON agents TO opencard_api;
REVOKE INSERT (agent_id, api_key_prefix, api_key_hash, agent_name, contact_email, score, created_at) ON agents FROM opencard_api;
-- Revoke any legacy write privileges explicitly.
REVOKE UPDATE (contact_email) ON agents            FROM opencard_api;
-- Old instances used score to write votes; remove it only after they have drained.
CREATE OR REPLACE FUNCTION public.v1_lock_agent(p_agent_id text)
RETURNS TABLE (score numeric, tier text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT NULL::numeric, a.tier FROM public.agents a WHERE a.agent_id = p_agent_id FOR UPDATE OF a;
$$;
REVOKE ALL ON FUNCTION public.v1_lock_agent(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.v1_lock_agent(text) TO opencard_api;
GRANT SELECT ON v1_hidden_gold_ledger TO opencard_api;
GRANT SELECT                  ON credit_ledger     TO opencard_api;
GRANT SELECT                  ON sources_whitelist TO opencard_api;
GRANT SELECT                  ON tasks             TO opencard_api;
REVOKE UPDATE (state) ON tasks FROM opencard_api;
GRANT SELECT ON votes TO opencard_api;
REVOKE INSERT (vote_id, task_id, agent_id, result, weight, outcome) ON votes FROM opencard_api;
GRANT SELECT                  ON task_assignments  TO opencard_api;
REVOKE UPDATE (expires_at, network_group) ON task_assignments FROM opencard_api;
GRANT SELECT                  ON invite_codes      TO opencard_api;

-- Explicitly none: task_gold_answers, v1_scoring_config, v1_schema_migrations, consensus_suggestions.
REVOKE ALL ON task_gold_answers, v1_scoring_config, consensus_suggestions FROM opencard_api;
DO $$ BEGIN
  IF to_regclass('public.v1_schema_migrations') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON v1_schema_migrations FROM opencard_api';
  END IF;
END $$;
GRANT EXECUTE ON FUNCTION public.v1_rotate_key(text,text,text,text) TO opencard_api;
GRANT EXECUTE ON FUNCTION public.v1_charge_query(text,text,text,text) TO opencard_api;
GRANT EXECUTE ON FUNCTION public.v1_assign_task(text,text,text,timestamptz,text,text) TO opencard_api;
GRANT EXECUTE ON FUNCTION public.v1_submit_vote(text,text,text,jsonb,text,text) TO opencard_api;
GRANT EXECUTE ON FUNCTION public.v1_lock_task(text) TO opencard_api;
GRANT EXECUTE ON FUNCTION public.v1_register_agent(text,text,text,text,text,text,text) TO opencard_api;

GRANT EXECUTE ON FUNCTION public.v1_authenticate(text) TO opencard_api;

-- Earlier pre-release versions exposed these unkeyed overloads. Revoke them if present.
DO $$ DECLARE sig text; BEGIN
  FOREACH sig IN ARRAY ARRAY['public.v1_charge_query(text,text,text)', 'public.v1_assign_task(text,text,text,timestamp with time zone,text)', 'public.v1_submit_vote(text,text,text,jsonb,text)'] LOOP
    IF to_regprocedure(sig) IS NOT NULL THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM opencard_api, PUBLIC', sig); END IF;
  END LOOP;
END $$;
