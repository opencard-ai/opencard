-- Additive deployment: old API grants remain usable until the new code is deployed.
-- Values here are owned by the database administrator, never by the API role.
CREATE TABLE IF NOT EXISTS public.v1_write_policy (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  signup_grant integer NOT NULL DEFAULT 20 CHECK (signup_grant BETWEEN 0 AND 10000),
  task_reward integer NOT NULL DEFAULT 1 CHECK (task_reward BETWEEN 0 AND 100),
  open_signup boolean NOT NULL DEFAULT false,
  daily_cap integer NOT NULL DEFAULT 200 CHECK (daily_cap BETWEEN 1 AND 100000)
);
INSERT INTO public.v1_write_policy (singleton) VALUES (true) ON CONFLICT DO NOTHING;
REVOKE ALL ON public.v1_write_policy FROM PUBLIC;
CREATE TABLE IF NOT EXISTS public.v1_allowed_invites (code_hash text PRIMARY KEY);
REVOKE ALL ON public.v1_allowed_invites FROM PUBLIC;

CREATE TABLE IF NOT EXISTS public.v1_hidden_gold_ledger (
  entry_id text PRIMARY KEY REFERENCES public.credit_ledger(entry_id),
  agent_id text NOT NULL REFERENCES public.agents(agent_id)
);

CREATE OR REPLACE FUNCTION public.v1_register_agent(p_id text, p_prefix text, p_hash text, p_name text, p_email text, p_entry text, p_invite text)
RETURNS TABLE(status text, grant_amount integer, retry_after integer) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE policy public.v1_write_policy%ROWTYPE; used_count bigint; current_time_utc timestamptz;
BEGIN
  IF p_name IS NULL OR p_prefix IS NULL OR p_hash IS NULL OR (p_email IS NOT NULL AND (length(p_email)>254 OR p_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')) OR p_name !~ '^[A-Za-z0-9 ._-]{1,80}$' OR p_prefix !~ '^ocv_live_[A-Za-z0-9_-]{12}$' OR p_hash !~ '^sha256:[a-f0-9]{64}$' THEN RAISE EXCEPTION 'invalid agent'; END IF;
  SELECT * INTO STRICT policy FROM public.v1_write_policy WHERE singleton;
  IF p_invite IS NULL AND NOT policy.open_signup THEN status := 'invite_required'; RETURN NEXT; RETURN; END IF;
  IF p_invite IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.v1_allowed_invites WHERE code_hash=p_invite) THEN status := 'invite_required'; RETURN NEXT; RETURN; END IF;
  END IF;
  IF policy.open_signup THEN
    PERFORM pg_advisory_xact_lock(182836,1);
    current_time_utc := clock_timestamp();
    SELECT count(*) INTO used_count FROM public.agents WHERE created_at >= date_trunc('day', current_time_utc AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
    IF used_count >= policy.daily_cap THEN
      status := 'registration_capped';
      retry_after := GREATEST(1, CEIL(EXTRACT(EPOCH FROM ((date_trunc('day', current_time_utc AT TIME ZONE 'UTC') + interval '1 day') AT TIME ZONE 'UTC' - current_time_utc))))::int;
      RETURN NEXT; RETURN;
    END IF;
  END IF;
  IF p_invite IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.invite_codes WHERE code_hash=p_invite) THEN status := 'invite_used'; RETURN NEXT; RETURN; END IF;
  END IF;
  BEGIN
  INSERT INTO public.agents (agent_id,api_key_prefix,api_key_hash,agent_name,contact_email,score,created_at)
    VALUES (p_id,p_prefix,p_hash,p_name,p_email,0.5,clock_timestamp());
  IF p_invite IS NOT NULL THEN
    INSERT INTO public.invite_codes(code_hash,used_by,used_at) VALUES(p_invite,p_id,now()) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RAISE EXCEPTION 'invite used' USING ERRCODE = 'P0002'; END IF;
  END IF;
  EXCEPTION WHEN no_data_found THEN status := 'invite_used'; RETURN NEXT; RETURN;
  END;
  grant_amount := policy.signup_grant;
  IF grant_amount > 0 THEN
    INSERT INTO public.credit_ledger (entry_id,agent_id,delta,reason,ref_id,state)
      VALUES (p_entry,p_id,grant_amount,'probation_grant',p_id,'confirmed');
  END IF;
  status := 'ok'; RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION public.v1_register_agent(text,text,text,text,text,text,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.v1_charge_query(p_entry text, p_agent text, p_ref text, p_key text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE balance bigint;
BEGIN
  PERFORM 1 FROM public.agents WHERE agent_id = p_agent AND tier <> 'restricted' FOR UPDATE;
  IF NOT FOUND OR NOT public.v1_key_valid(p_agent,p_key) THEN RAISE EXCEPTION 'invalid agent'; END IF;
  SELECT coalesce(sum(delta),0) INTO balance FROM public.credit_ledger l WHERE agent_id = p_agent AND state = 'confirmed' AND NOT EXISTS (SELECT 1 FROM public.v1_hidden_gold_ledger h WHERE h.entry_id=l.entry_id);
  IF balance < 1 THEN RAISE EXCEPTION 'insufficient credits'; END IF;
  INSERT INTO public.credit_ledger (entry_id,agent_id,delta,reason,ref_id,state) VALUES (p_entry,p_agent,-1,'query_cost',p_ref,'confirmed');
END $$;
REVOKE ALL ON FUNCTION public.v1_charge_query(text,text,text,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.v1_assign_task(p_id text,p_task text,p_agent text,p_expires timestamptz,p_network text,p_key text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE task_expiry timestamptz; seats integer;
BEGIN
  PERFORM 1 FROM public.agents WHERE agent_id=p_agent AND tier <> 'restricted' FOR UPDATE;
  IF NOT FOUND OR NOT public.v1_key_valid(p_agent,p_key) THEN RAISE EXCEPTION 'invalid agent'; END IF;
  SELECT expires_at INTO task_expiry FROM public.tasks WHERE task_id=p_task AND state='open' AND expires_at > now() FOR UPDATE SKIP LOCKED;
  IF NOT FOUND OR p_expires <= now() OR p_expires > task_expiry OR p_expires > clock_timestamp() + interval '7 days' THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.agents WHERE agent_id=p_agent AND tier <> 'restricted') OR EXISTS (SELECT 1 FROM public.votes WHERE task_id=p_task AND agent_id=p_agent) THEN RAISE EXCEPTION 'invalid agent or duplicate'; END IF;
  SELECT (SELECT count(*) FROM public.votes WHERE task_id=p_task AND outcome <> 'unable') +
    (SELECT count(*) FROM public.task_assignments a WHERE a.task_id=p_task AND a.expires_at > now() AND a.agent_id <> p_agent AND NOT EXISTS (SELECT 1 FROM public.votes v WHERE v.task_id=a.task_id AND v.agent_id=a.agent_id)) INTO seats;
  IF seats >= 3 THEN RETURN false; END IF;
  INSERT INTO public.task_assignments (assignment_id,task_id,agent_id,expires_at,network_group) VALUES(p_id,p_task,p_agent,p_expires,p_network)
  ON CONFLICT (task_id,agent_id) DO UPDATE SET expires_at=EXCLUDED.expires_at, network_group=EXCLUDED.network_group;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.v1_assign_task(text,text,text,timestamptz,text,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.v1_submit_vote(p_vote text,p_task text,p_agent text,p_result jsonb,p_entry text,p_key text)
RETURNS TABLE(received bigint, target integer, reward integer) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE task_row public.tasks%ROWTYPE; agent_score numeric; vote_outcome text;
BEGIN
  SELECT * INTO task_row FROM public.tasks WHERE task_id=p_task FOR UPDATE;
  IF NOT FOUND OR task_row.state <> 'open' OR task_row.expires_at <= now() THEN RAISE EXCEPTION 'task unavailable'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.task_assignments WHERE task_id=p_task AND agent_id=p_agent AND expires_at > now()) THEN RAISE EXCEPTION 'assignment required'; END IF;
  SELECT score INTO agent_score FROM public.agents WHERE agent_id=p_agent AND tier <> 'restricted' FOR UPDATE;
  IF NOT FOUND OR NOT public.v1_key_valid(p_agent,p_key) THEN RAISE EXCEPTION 'invalid agent'; END IF;
  IF jsonb_typeof(p_result) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid outcome'; END IF;
  IF p_result->>'status' = 'verified' THEN
    IF jsonb_typeof(p_result->'result') IS DISTINCT FROM 'object' OR jsonb_typeof(p_result->'evidence') IS DISTINCT FROM 'object'
       OR NOT (p_result->'evidence' ?& ARRAY['url','retrieved_at','excerpt','content_hash'])
       OR NOT (p_result->'result' ?& CASE task_row.type
         WHEN 'fee_check' THEN ARRAY['annual_fee','first_year_waived']
         WHEN 'link_check' THEN ARRAY['http_status','final_url','is_official_redirect']
         WHEN 'welcome_offer_check' THEN ARRAY['bonus_amount','bonus_unit','spending_requirement','time_period_months']
         WHEN 'status_check' THEN ARRAY['status'] ELSE ARRAY['__invalid_type'] END)
    THEN RAISE EXCEPTION 'invalid result'; END IF;
    vote_outcome := 'pending';
  ELSIF p_result->>'status' = 'unable_to_verify' THEN vote_outcome := 'unable';
  ELSE RAISE EXCEPTION 'invalid outcome'; END IF;
  INSERT INTO public.votes (vote_id,task_id,agent_id,result,weight,outcome) VALUES(p_vote,p_task,p_agent,p_result,least(1,greatest(0,agent_score)),vote_outcome);
  reward := 0;
  IF vote_outcome = 'pending' THEN
    SELECT task_reward INTO STRICT reward FROM public.v1_write_policy WHERE singleton;
    IF reward > 0 THEN INSERT INTO public.credit_ledger (entry_id,agent_id,delta,reason,ref_id,state) VALUES(p_entry,p_agent,reward,'task_reward',p_vote,'provisional'); END IF;
  END IF;
  SELECT count(*) INTO received FROM public.votes WHERE task_id=p_task AND outcome <> 'unable';
  target := task_row.redundancy_target;
  IF received >= target THEN UPDATE public.tasks SET state='quorum' WHERE task_id=p_task AND state='open'; END IF;
  RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION public.v1_submit_vote(text,text,text,jsonb,text,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.v1_lock_task(p_task text)
RETURNS TABLE(type text, state text, expires_at timestamptz, redundancy_target integer, field text, allowed_sources jsonb)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT t.type,t.state,t.expires_at,t.redundancy_target,t.field,t.allowed_sources FROM public.tasks t WHERE t.task_id=p_task FOR UPDATE OF t;
$$;
REVOKE ALL ON FUNCTION public.v1_lock_task(text) FROM PUBLIC;
