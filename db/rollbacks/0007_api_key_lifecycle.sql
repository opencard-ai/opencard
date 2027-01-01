-- Roll back application code first. This discards revocation and expiry state.
DROP FUNCTION IF EXISTS public.v1_rotate_key(text,text,text,text);
ALTER TABLE public.agents DROP COLUMN IF EXISTS revoked_at;
ALTER TABLE public.agents DROP COLUMN IF EXISTS expires_at;
