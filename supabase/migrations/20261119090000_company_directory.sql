BEGIN;

-- Existing installations already have this directory. This also allows a fresh local reset.
CREATE TABLE IF NOT EXISTS public.companies (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE,
  website text,
  country text,
  monitoring_enabled boolean DEFAULT false,
  connection_status text DEFAULT 'not_tested',
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.companies FROM anon, authenticated;
GRANT SELECT ON public.companies TO anon, authenticated;
GRANT ALL ON public.companies TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.companies_id_seq TO service_role;

DROP POLICY IF EXISTS internradar_read_company_directory ON public.companies;
CREATE POLICY internradar_read_company_directory ON public.companies
  FOR SELECT TO anon, authenticated USING (true);

COMMIT;
