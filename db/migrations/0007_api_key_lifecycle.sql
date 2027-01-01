-- Apply before deploying lifecycle-aware API code. Existing keys remain active.
ALTER TABLE public.agents ADD COLUMN IF NOT EXISTS revoked_at timestamptz;
ALTER TABLE public.agents ADD COLUMN IF NOT EXISTS expires_at timestamptz;
CREATE OR REPLACE FUNCTION public.v1_rotate_key(p_agent text, p_old_hash text, p_prefix text, p_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_prefix !~ '^ocv_live_[A-Za-z0-9_-]{12}$' OR p_hash !~ '^sha256:[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'invalid key';
  END IF;
  UPDATE public.agents SET api_key_prefix = p_prefix, api_key_hash = p_hash, revoked_at = NULL, expires_at = NULL
   WHERE agent_id = p_agent AND api_key_hash = p_old_hash AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now());
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.v1_rotate_key(text,text,text,text) FROM PUBLIC;
