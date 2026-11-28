BEGIN;

CREATE TABLE IF NOT EXISTS public.internradar_runtime_tokens (
  purpose text PRIMARY KEY CHECK (purpose IN ('admin','worker')),
  token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$')
);
ALTER TABLE public.internradar_runtime_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.internradar_runtime_tokens FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.internradar_runtime_tokens TO service_role;

DO $tokens$
DECLARE
  token_name text;
  kind text;
  secret_value text;
BEGIN
  FOREACH kind IN ARRAY ARRAY['admin','worker'] LOOP
    token_name := 'internradar_' || kind || '_token';
    SELECT decrypted_secret INTO secret_value FROM vault.decrypted_secrets WHERE name = token_name;
    IF NOT FOUND THEN
      secret_value := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
      PERFORM vault.create_secret(secret_value, token_name, 'InternRadar ' || kind || ' authorization');
    END IF;
    INSERT INTO public.internradar_runtime_tokens(purpose,token_hash)
    VALUES (kind,encode(sha256(convert_to(secret_value,'UTF8')),'hex'))
    ON CONFLICT (purpose) DO UPDATE SET token_hash = EXCLUDED.token_hash;
  END LOOP;
END
$tokens$;

CREATE OR REPLACE FUNCTION public.verify_internradar_worker_token(p_token text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $function$
  SELECT length(p_token) = 64 AND EXISTS (
    SELECT 1 FROM public.internradar_runtime_tokens WHERE purpose = 'worker'
      AND token_hash = encode(sha256(convert_to(p_token,'UTF8')),'hex')
  );
$function$;
REVOKE ALL ON FUNCTION public.verify_internradar_worker_token(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_internradar_worker_token(text) TO service_role;

COMMIT;
