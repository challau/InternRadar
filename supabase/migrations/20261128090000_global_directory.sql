BEGIN;

ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS official_domain text,
  ADD COLUMN IF NOT EXISTS official_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS careers_url text;

CREATE UNIQUE INDEX IF NOT EXISTS companies_official_domain_unique
  ON public.companies (official_domain) WHERE official_domain IS NOT NULL;
CREATE INDEX IF NOT EXISTS companies_name_lookup_idx ON public.companies (lower(name));

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
DO $indexes$
DECLARE extension_schema text;
BEGIN
  SELECT pg_namespace.nspname INTO extension_schema
    FROM pg_extension JOIN pg_namespace ON pg_namespace.oid = pg_extension.extnamespace
    WHERE pg_extension.extname = 'pg_trgm';
  EXECUTE format('CREATE INDEX IF NOT EXISTS companies_name_trgm_idx ON public.companies USING gin (name %I.gin_trgm_ops)', extension_schema);
END
$indexes$;

DO $migration$
DECLARE company_id_type text;
BEGIN
  SELECT format_type(atttypid, atttypmod) INTO company_id_type
    FROM pg_attribute WHERE attrelid = 'public.companies'::regclass AND attname = 'id' AND NOT attisdropped;
  EXECUTE format($ddl$
    CREATE TABLE public.company_discovery_requests (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      search_name text NOT NULL CHECK (char_length(search_name) BETWEEN 2 AND 120),
      lookup_key text NOT NULL UNIQUE CHECK (char_length(lookup_key) BETWEEN 2 AND 120),
      company_id %s REFERENCES public.companies(id) ON DELETE SET NULL,
      status text NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'running', 'verified', 'unsupported', 'needs_review', 'failed')),
      attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
      lease_token uuid,
      lease_until timestamptz,
      next_attempt_at timestamptz NOT NULL DEFAULT now(),
      website text,
      careers_url text,
      detected_provider text,
      message text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  $ddl$, company_id_type);
END
$migration$;

CREATE INDEX company_discovery_due_idx ON public.company_discovery_requests (next_attempt_at)
  WHERE status = 'queued';
CREATE INDEX company_discovery_leases_idx ON public.company_discovery_requests (lease_until)
  WHERE status = 'running';
CREATE INDEX company_discovery_company_idx ON public.company_discovery_requests (company_id);
ALTER TABLE public.company_discovery_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.company_discovery_requests FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.company_discovery_requests TO service_role;

COMMIT;
