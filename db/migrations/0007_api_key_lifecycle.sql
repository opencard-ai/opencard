-- Apply before deploying lifecycle-aware API code. Existing keys remain active.
ALTER TABLE public.agents ADD COLUMN IF NOT EXISTS revoked_at timestamptz;
ALTER TABLE public.agents ADD COLUMN IF NOT EXISTS expires_at timestamptz;
CREATE OR REPLACE FUNCTION public.v1_key_valid(p_agent text, p_key text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.agents a WHERE a.agent_id=p_agent
    AND p_key ~ '^ocv_live_[A-Za-z0-9_-]{43}$' AND a.api_key_prefix=left(p_key,21)
    AND a.api_key_hash='sha256:' || encode(sha256(convert_to(p_key,'UTF8')),'hex')
    AND a.revoked_at IS NULL AND (a.expires_at IS NULL OR a.expires_at > now()));
$$;
REVOKE ALL ON FUNCTION public.v1_key_valid(text,text) FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.v1_rotate_key(p_agent text, p_old_hash text, p_prefix text, p_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_old_hash IS NULL OR p_hash IS NULL OR p_prefix IS NULL OR p_hash !~ '^ocv_live_[A-Za-z0-9_-]{43}$' OR p_prefix <> left(p_hash,21) THEN
    RAISE EXCEPTION 'invalid key';
  END IF;
  PERFORM 1 FROM public.agents WHERE agent_id=p_agent FOR UPDATE;
  IF NOT public.v1_key_valid(p_agent,p_old_hash) THEN RETURN false; END IF;
  UPDATE public.agents SET api_key_prefix=p_prefix,
    api_key_hash='sha256:' || encode(sha256(convert_to(p_hash,'UTF8')),'hex') WHERE agent_id=p_agent;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.v1_rotate_key(text,text,text,text) FROM PUBLIC;
