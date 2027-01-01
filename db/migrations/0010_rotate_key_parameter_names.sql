-- PostgreSQL cannot rename input parameters with CREATE OR REPLACE. Recreate the
-- function atomically and restore existing explicit EXECUTE grants (never PUBLIC).
DO $migration$
DECLARE grant_row record; grants jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object('role', r.rolname, 'grantable', a.is_grantable)), '[]'::jsonb)
    INTO grants
    FROM pg_proc p
    CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    JOIN pg_roles r ON r.oid = a.grantee
    WHERE p.oid = 'public.v1_rotate_key(text,text,text,text)'::regprocedure
      AND a.privilege_type = 'EXECUTE' AND a.grantee <> p.proowner;
  DROP FUNCTION public.v1_rotate_key(text,text,text,text);
  EXECUTE $function$
    CREATE FUNCTION public.v1_rotate_key(p_agent text, p_old_key text, p_prefix text, p_new_key text)
    RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $body$
    BEGIN
      IF p_old_key IS NULL OR p_new_key IS NULL OR p_prefix IS NULL OR p_new_key !~ '^ocv_live_[A-Za-z0-9_-]{43}$' OR p_prefix <> left(p_new_key,21) THEN
        RAISE EXCEPTION 'invalid key';
      END IF;
      PERFORM 1 FROM public.agents WHERE agent_id=p_agent FOR UPDATE;
      IF NOT public.v1_key_valid(p_agent,p_old_key) THEN RETURN false; END IF;
      UPDATE public.agents SET api_key_prefix=p_prefix,
        api_key_hash='sha256:' || encode(sha256(convert_to(p_new_key,'UTF8')),'hex') WHERE agent_id=p_agent;
      RETURN FOUND;
    END $body$
  $function$;
  REVOKE ALL ON FUNCTION public.v1_rotate_key(text,text,text,text) FROM PUBLIC;
  FOR grant_row IN SELECT * FROM jsonb_to_recordset(grants) AS x(role text, grantable boolean) LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.v1_rotate_key(text,text,text,text) TO %I%s',
      grant_row.role, CASE WHEN grant_row.grantable THEN ' WITH GRANT OPTION' ELSE '' END);
  END LOOP;
END $migration$;
