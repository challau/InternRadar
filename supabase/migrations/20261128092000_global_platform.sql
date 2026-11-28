BEGIN;

CREATE TABLE public.job_categories (
  id text PRIMARY KEY,
  label text NOT NULL UNIQUE
);
INSERT INTO public.job_categories (id, label) VALUES
  ('software_engineering','Software engineering'), ('ai_ml','AI and machine learning'),
  ('backend','Backend'), ('frontend','Frontend'), ('full_stack','Full stack'),
  ('data_science','Data science'), ('devops','DevOps'), ('cloud','Cloud'),
  ('cybersecurity','Cybersecurity'), ('fde','Forward deployed engineering'), ('other','Other');
ALTER TABLE public.jobs ADD CONSTRAINT jobs_job_category_fk
  FOREIGN KEY (job_category) REFERENCES public.job_categories(id);

CREATE TABLE public.job_title_synonyms (
  alias text PRIMARY KEY,
  canonical text NOT NULL
);
INSERT INTO public.job_title_synonyms (alias, canonical) VALUES
  ('sde intern','software engineer intern'), ('swe intern','software engineer intern'),
  ('software development engineer intern','software engineer intern'),
  ('software engineering internship','software engineer intern'),
  ('software engineering intern','software engineer intern'),
  ('software engineer internship','software engineer intern'),
  ('fde','forward deployed engineer'), ('ml engineer','machine learning engineer');

CREATE FUNCTION public.normalize_job_search(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT SET search_path = ''
AS $function$
  SELECT regexp_replace(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(lower(p_text), '\m(?:sde|swe|software development engineer|software engineering)\M', 'software engineer', 'g'),
          '\m internships? \M', 'intern', 'gx'),
        '\m fde \M', 'forward deployed engineer', 'gx'),
      '\m ml \M', 'machine learning', 'gx'),
    '\m full[- ]stack \M', 'full stack', 'gx');
$function$;

ALTER TABLE public.jobs
  ADD COLUMN normalized_title text GENERATED ALWAYS AS (public.normalize_job_search(title)) STORED,
  ADD COLUMN global_search_document tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english'::regconfig, public.normalize_job_search(title)), 'A') ||
    setweight(to_tsvector('english'::regconfig, coalesce(company_name, '')), 'A') ||
    setweight(to_tsvector('english'::regconfig, coalesce(location_text, '')), 'B') ||
    setweight(to_tsvector('english'::regconfig, coalesce(description, '')), 'D')
  ) STORED;

CREATE INDEX jobs_global_search_idx ON public.jobs USING gin (global_search_document)
  WHERE is_verified AND status = 'active';
CREATE INDEX jobs_active_company_posted_idx ON public.jobs (company_id, posted_at DESC NULLS LAST, id DESC)
  WHERE is_verified AND status = 'active';
CREATE INDEX jobs_active_posted_idx ON public.jobs (posted_at DESC NULLS LAST, id DESC)
  WHERE is_verified AND status = 'active';
CREATE INDEX jobs_active_category_idx ON public.jobs (job_category, posted_at DESC NULLS LAST)
  WHERE is_verified AND status = 'active';
CREATE INDEX jobs_active_lower_country_idx ON public.jobs (lower(country))
  WHERE is_verified AND status = 'active';
CREATE INDEX jobs_active_countries_idx ON public.jobs USING gin (countries)
  WHERE is_verified AND status = 'active';
CREATE INDEX jobs_created_verified_idx ON public.jobs (created_at DESC)
  WHERE is_verified;

ALTER TABLE public.job_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_title_synonyms ENABLE ROW LEVEL SECURITY;
CREATE POLICY job_categories_read ON public.job_categories FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY job_title_synonyms_read ON public.job_title_synonyms FOR SELECT TO anon, authenticated USING (true);
REVOKE ALL ON public.job_categories, public.job_title_synonyms FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.job_categories, public.job_title_synonyms TO anon, authenticated;
GRANT ALL ON public.job_categories, public.job_title_synonyms TO service_role;

CREATE FUNCTION public.public_job_record(p_job public.jobs) RETURNS jsonb
LANGUAGE sql STABLE PARALLEL SAFE STRICT SET search_path = ''
AS $function$
  SELECT to_jsonb(p_job) - ARRAY['source_payload','search_document','global_search_document'];
$function$;

CREATE FUNCTION public.search_global_jobs(
  p_query text DEFAULT NULL, p_country text DEFAULT NULL, p_city text DEFAULT NULL,
  p_job_type text DEFAULT NULL, p_employment_type text DEFAULT NULL, p_work_mode text DEFAULT NULL,
  p_experience_min numeric DEFAULT NULL, p_experience_max numeric DEFAULT NULL,
  p_experience_level text DEFAULT NULL, p_company_id text DEFAULT NULL, p_category text DEFAULT NULL,
  p_posted text DEFAULT NULL, p_graduation_year integer DEFAULT NULL,
  p_sort text DEFAULT 'relevance', p_limit integer DEFAULT 25, p_offset integer DEFAULT 0
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $function$
  WITH params AS MATERIALIZED (
    SELECT CASE WHEN nullif(trim(p_query), '') IS NOT NULL THEN websearch_to_tsquery('english'::regconfig,
      coalesce((SELECT canonical FROM public.job_title_synonyms WHERE alias = lower(trim(p_query))),
        public.normalize_job_search(left(p_query, 160)))) END AS terms,
      CASE p_posted WHEN '24h' THEN now() - interval '24 hours'
        WHEN '7d' THEN now() - interval '7 days' WHEN '30d' THEN now() - interval '30 days' END AS since
  ), matches AS MATERIALIZED (
    SELECT j.id, j.posted_at, j.last_verified_at,
      CASE WHEN params.terms IS NOT NULL AND coalesce(p_sort, 'relevance') = 'relevance'
        THEN ts_rank_cd(j.global_search_document, params.terms) ELSE 0 END AS rank
    FROM public.jobs j CROSS JOIN params
    WHERE j.is_verified AND j.status = 'active' AND j.last_verified_at >= now() - interval '7 days'
      AND (params.terms IS NULL OR j.global_search_document @@ params.terms)
      AND (p_company_id IS NULL OR j.company_id = (SELECT c.id FROM public.companies c WHERE c.id::text = p_company_id))
      AND (p_country IS NULL OR lower(j.country) = lower(p_country) OR j.countries @> ARRAY[p_country])
      AND (p_city IS NULL OR strpos(lower(coalesce(j.location_text, '')), lower(p_city)) > 0)
      AND (p_job_type IS NULL OR j.job_type = p_job_type)
      AND (p_employment_type IS NULL OR coalesce(j.employment_type, j.job_type) = p_employment_type)
      AND (p_category IS NULL OR j.job_category = p_category)
      AND (p_work_mode IS NULL OR j.work_mode = p_work_mode)
      AND (p_experience_level IS NULL OR j.experience_level = p_experience_level
        OR (p_experience_level = 'student' AND j.job_type IN ('internship','apprenticeship'))
        OR (p_experience_level = 'fresher' AND j.job_type IN ('fresher','graduate')))
      AND (p_experience_max IS NULL OR j.experience_min_years <= p_experience_max)
      AND (p_experience_min IS NULL OR (j.experience_min_years IS NOT NULL
        AND (coalesce(j.experience_max_years, CASE WHEN j.experience_text LIKE '%+%' THEN 100 ELSE j.experience_min_years END) >= p_experience_min)))
      AND (params.since IS NULL OR j.posted_at >= params.since)
      AND (p_graduation_year IS NULL OR j.graduation_year = p_graduation_year)
  ), page AS (
    SELECT id, rank, posted_at, last_verified_at FROM matches
    ORDER BY rank DESC,
      CASE WHEN p_sort = 'verified' THEN last_verified_at END DESC NULLS LAST,
      posted_at DESC NULLS LAST, last_verified_at DESC, id DESC
    LIMIT least(greatest(coalesce(p_limit, 25), 1), 50)
    OFFSET least(greatest(coalesce(p_offset, 0), 0), 500000)
  )
  SELECT jsonb_build_object('total', (SELECT count(*) FROM matches), 'items', coalesce((
    SELECT jsonb_agg(public.public_job_record(j) ORDER BY page.rank DESC,
      CASE WHEN p_sort = 'verified' THEN page.last_verified_at END DESC NULLS LAST,
      page.posted_at DESC NULLS LAST, page.last_verified_at DESC, page.id DESC)
    FROM page JOIN public.jobs j ON j.id = page.id
  ), '[]'::jsonb));
$function$;

REVOKE ALL ON FUNCTION public.search_global_jobs(text,text,text,text,text,text,numeric,numeric,text,text,text,text,integer,text,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_global_jobs(text,text,text,text,text,text,numeric,numeric,text,text,text,text,integer,text,integer,integer) TO anon, authenticated, service_role;

-- Only the application backend (with explicit field projection) reads private feed state.
CREATE TABLE public.global_monitor_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.global_monitor_settings (id) VALUES (true);

CREATE FUNCTION public.global_dashboard_stats() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $function$
  WITH active AS MATERIALIZED (
    SELECT id, country, job_type, employment_type, created_at, updated_at, change_status
    FROM public.jobs WHERE is_verified AND status = 'active' AND last_verified_at >= now() - interval '7 days'
  ), company_rollup AS MATERIALIZED (
    SELECT company_id, max(last_successful_at) AS last_successful_at
    FROM public.company_sources WHERE monitoring_enabled AND is_verified GROUP BY company_id
  )
  SELECT jsonb_build_object(
    'active_jobs', (SELECT count(*) FROM active),
    'companies_monitored', (SELECT count(*) FROM company_rollup),
    'internships', (SELECT count(*) FROM active WHERE job_type = 'internship'),
    'full_time', (SELECT count(*) FROM active WHERE job_type = 'full_time' OR employment_type = 'full_time'),
    'new_today', (SELECT count(*) FROM active WHERE created_at >= date_trunc('day', now(), 'Asia/Kolkata')),
    'recently_updated', (SELECT count(*) FROM active WHERE change_status = 'updated' AND updated_at >= now() - interval '7 days'),
    'expired', (SELECT count(*) FROM public.jobs WHERE is_verified AND status IN ('closed','expired')),
    'failed_syncs', (SELECT count(*) FROM public.company_sources WHERE connection_status = 'failed'),
    'by_country', coalesce((SELECT jsonb_agg(to_jsonb(rows) ORDER BY count DESC, label) FROM (
      SELECT coalesce(nullif(country, ''), 'Unknown') AS label, count(*) FROM active GROUP BY 1 ORDER BY count(*) DESC LIMIT 20
    ) rows), '[]'::jsonb),
    'by_employment', coalesce((SELECT jsonb_agg(to_jsonb(rows) ORDER BY count DESC, label) FROM (
      SELECT coalesce(employment_type, job_type, 'unknown') AS label, count(*) FROM active GROUP BY 1
    ) rows), '[]'::jsonb),
    'recent_jobs', coalesce((SELECT jsonb_agg(public.public_job_record(j) ORDER BY j.created_at DESC, j.id DESC)
      FROM (SELECT id FROM active ORDER BY created_at DESC, id DESC LIMIT 8) a JOIN public.jobs j USING (id)), '[]'::jsonb),
    'recent_companies', coalesce((SELECT jsonb_agg(to_jsonb(rows) ORDER BY last_successful_at DESC NULLS LAST, id) FROM (
      SELECT c.id, c.name, r.last_successful_at FROM company_rollup r JOIN public.companies c ON c.id = r.company_id
      ORDER BY r.last_successful_at DESC NULLS LAST, c.id LIMIT 8
    ) rows), '[]'::jsonb),
    'source_status', coalesce((SELECT jsonb_agg(to_jsonb(rows) ORDER BY label) FROM (
      SELECT CASE WHEN NOT monitoring_enabled THEN 'disabled' ELSE connection_status END AS label, count(*)
      FROM public.company_sources GROUP BY 1
    ) rows), '[]'::jsonb)
  );
$function$;
REVOKE ALL ON FUNCTION public.global_dashboard_stats() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.global_dashboard_stats() TO service_role;

CREATE TABLE public.saved_jobs (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  job_id bigint NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, job_id)
);
CREATE INDEX saved_jobs_job_idx ON public.saved_jobs (job_id);
CREATE INDEX saved_jobs_user_recent_idx ON public.saved_jobs(user_id, created_at DESC);
CREATE TABLE public.applied_jobs (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  job_id bigint NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, job_id)
);
CREATE INDEX applied_jobs_job_idx ON public.applied_jobs (job_id);
CREATE INDEX applied_jobs_user_recent_idx ON public.applied_jobs(user_id, created_at DESC);

DO $migration$
DECLARE company_id_type text;
BEGIN
  SELECT format_type(atttypid, atttypmod) INTO company_id_type
    FROM pg_attribute WHERE attrelid = 'public.companies'::regclass AND attname = 'id' AND NOT attisdropped;
  EXECUTE format($ddl$
    CREATE TABLE public.favorite_companies (
      user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
      company_id %s NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(user_id, company_id)
    )
  $ddl$, company_id_type);
END
$migration$;
CREATE INDEX favorite_companies_company_idx ON public.favorite_companies(company_id);

CREATE TABLE public.user_preferences (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  theme text NOT NULL DEFAULT 'system' CHECK (theme IN ('system','dark','light')),
  graduation_year integer CHECK (graduation_year BETWEEN 2020 AND 2100),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.search_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  query text NOT NULL CHECK (length(query) <= 160),
  filters jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(filters) = 'object' AND octet_length(filters::text) <= 3000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX search_history_user_idx ON public.search_history(user_id, created_at DESC, id DESC);

CREATE TABLE public.job_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  query text NOT NULL CHECK (length(query) <= 160),
  filters jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(filters) = 'object' AND octet_length(filters::text) <= 3000),
  channel text NOT NULL DEFAULT 'in_app' CHECK (channel IN ('in_app','email')),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, query, filters, channel)
);
CREATE INDEX job_alerts_enabled_idx ON public.job_alerts (created_at) WHERE enabled;

CREATE TABLE public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  alert_id uuid REFERENCES public.job_alerts(id) ON DELETE SET NULL,
  job_id bigint NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('in_app','email')),
  delivery_state text NOT NULL CHECK (delivery_state IN ('pending','sent','failed','in_app')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(alert_id,job_id)
);
CREATE INDEX notifications_user_idx ON public.notifications(user_id, created_at DESC);
CREATE INDEX notifications_job_idx ON public.notifications(job_id);
CREATE INDEX notifications_email_due_idx ON public.notifications(next_attempt_at) WHERE delivery_state = 'pending';

CREATE TABLE public.job_reports (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  job_id bigint NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,job_id)
);
CREATE INDEX job_reports_job_idx ON public.job_reports(job_id);

DO $access$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['global_monitor_settings','saved_jobs','applied_jobs','favorite_companies',
    'user_preferences','search_history','job_alerts','notifications','job_reports'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', relation);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', relation);
  END LOOP;
END
$access$;
GRANT USAGE, SELECT ON SEQUENCE public.search_history_id_seq TO service_role;

CREATE FUNCTION public.enqueue_job_alerts(p_limit integer DEFAULT 250) RETURNS integer
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = ''
AS $function$
  WITH eligible AS MATERIALIZED (
    SELECT a.id, a.user_id, j.id AS job_id, a.channel
    FROM public.jobs j JOIN public.job_alerts a
      ON a.enabled AND a.created_at <= j.created_at
    WHERE j.is_verified AND j.status = 'active' AND j.last_verified_at >= now() - interval '7 days'
      AND j.created_at >= now() - interval '48 hours'
      AND (a.query = '' OR j.global_search_document @@ websearch_to_tsquery('english'::regconfig, public.normalize_job_search(a.query)))
      AND (a.filters->>'p_company_id' IS NULL OR j.company_id::text = a.filters->>'p_company_id')
      AND (a.filters->>'p_category' IS NULL OR j.job_category = a.filters->>'p_category')
      AND (a.filters->>'p_country' IS NULL OR lower(j.country) = lower(a.filters->>'p_country')
        OR j.countries @> ARRAY[a.filters->>'p_country'])
      AND (a.filters->>'p_city' IS NULL OR strpos(lower(coalesce(j.location_text, '')), lower(a.filters->>'p_city')) > 0)
      AND (a.filters->>'p_job_type' IS NULL OR j.job_type = a.filters->>'p_job_type')
      AND (a.filters->>'p_employment_type' IS NULL OR coalesce(j.employment_type,j.job_type) = a.filters->>'p_employment_type')
      AND (a.filters->>'p_work_mode' IS NULL OR j.work_mode = a.filters->>'p_work_mode')
      AND (a.filters->>'p_experience_level' IS NULL OR j.experience_level = a.filters->>'p_experience_level'
        OR (a.filters->>'p_experience_level' = 'student' AND j.job_type IN ('internship','apprenticeship'))
        OR (a.filters->>'p_experience_level' = 'fresher' AND j.job_type IN ('fresher','graduate')))
      AND (a.filters->>'p_experience_max' IS NULL OR j.experience_min_years <= (a.filters->>'p_experience_max')::numeric)
      AND (a.filters->>'p_experience_min' IS NULL OR (j.experience_min_years IS NOT NULL
        AND coalesce(j.experience_max_years, CASE WHEN j.experience_text LIKE '%+%' THEN 100 ELSE j.experience_min_years END)
          >= (a.filters->>'p_experience_min')::numeric))
      AND (a.filters->>'p_posted' IS NULL OR j.posted_at >= CASE a.filters->>'p_posted'
        WHEN '24h' THEN now() - interval '24 hours' WHEN '7d' THEN now() - interval '7 days'
        WHEN '30d' THEN now() - interval '30 days' END)
      AND (a.filters->>'p_graduation_year' IS NULL OR j.graduation_year::text = a.filters->>'p_graduation_year')
      AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.alert_id = a.id AND n.job_id = j.id)
    ORDER BY j.created_at, a.id, j.id
    LIMIT least(greatest(coalesce(p_limit, 250), 1), 1000)
  ), inserted AS (
    INSERT INTO public.notifications (user_id,alert_id,job_id,channel,delivery_state)
    SELECT user_id, id, job_id, channel, CASE WHEN channel = 'email' THEN 'pending' ELSE 'in_app' END FROM eligible
    ON CONFLICT (alert_id,job_id) DO NOTHING RETURNING 1
  ) SELECT count(*)::integer FROM inserted;
$function$;

CREATE FUNCTION public.claim_job_alert_emails(p_limit integer DEFAULT 20) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = ''
AS $function$
  WITH due AS (
    SELECT id FROM public.notifications
      WHERE delivery_state = 'pending' AND next_attempt_at <= now()
      ORDER BY next_attempt_at, id LIMIT least(greatest(coalesce(p_limit, 20), 1), 50)
      FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.notifications n SET lease_token = gen_random_uuid(), next_attempt_at = now() + interval '5 minutes',
      attempts = attempts + 1 FROM due WHERE n.id = due.id
    RETURNING n.id,n.lease_token,n.attempts,n.user_id,n.alert_id,n.job_id
  ) SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'lease_token', c.lease_token, 'attempts', c.attempts,
    'email', CASE WHEN a.enabled AND a.channel = 'email' AND u.email_confirmed_at IS NOT NULL
        AND j.status = 'active' AND j.is_verified AND j.last_verified_at >= now() - interval '7 days' THEN u.email END,
    'title', j.title, 'company', j.company_name, 'job_id', j.id)), '[]'::jsonb)
  FROM claimed c LEFT JOIN public.job_alerts a ON a.id = c.alert_id
    JOIN public.jobs j ON j.id = c.job_id JOIN auth.users u ON u.id = c.user_id;
$function$;

CREATE FUNCTION public.record_job_search(p_user_id uuid, p_query text, p_filters jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 47));
  IF EXISTS (SELECT 1 FROM public.search_history WHERE user_id = p_user_id AND query = p_query
      AND filters = p_filters AND created_at >= now() - interval '5 minutes') THEN
    RETURN;
  END IF;
  INSERT INTO public.search_history(user_id,query,filters) VALUES (p_user_id,p_query,p_filters);
  DELETE FROM public.search_history WHERE id IN (SELECT id FROM public.search_history WHERE user_id = p_user_id
    ORDER BY created_at DESC, id DESC OFFSET 100);
END;
$function$;

CREATE FUNCTION public.create_job_alert(p_user_id uuid, p_query text, p_filters jsonb, p_channel text, p_enabled boolean)
RETURNS public.job_alerts LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $function$
DECLARE alert public.job_alerts;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 48));
  SELECT * INTO alert FROM public.job_alerts WHERE user_id = p_user_id AND query = p_query
    AND filters = p_filters AND channel = p_channel;
  IF FOUND THEN
    UPDATE public.job_alerts SET enabled = p_enabled WHERE id = alert.id RETURNING * INTO alert;
  ELSE
    IF (SELECT count(*) FROM public.job_alerts WHERE user_id = p_user_id) >= 25 THEN
      RAISE EXCEPTION 'Alert limit reached' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO public.job_alerts(user_id,query,filters,channel,enabled)
      VALUES (p_user_id,p_query,p_filters,p_channel,p_enabled) RETURNING * INTO alert;
  END IF;
  RETURN alert;
END;
$function$;

REVOKE ALL ON FUNCTION public.enqueue_job_alerts(integer), public.claim_job_alert_emails(integer),
  public.record_job_search(uuid,text,jsonb), public.create_job_alert(uuid,text,jsonb,text,boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_job_alerts(integer), public.claim_job_alert_emails(integer),
  public.record_job_search(uuid,text,jsonb), public.create_job_alert(uuid,text,jsonb,text,boolean) TO service_role;
-- Supabase commonly grants this already. The worker only reads these two Auth fields plus the key.
GRANT USAGE ON SCHEMA auth TO service_role;
GRANT SELECT (id,email,email_confirmed_at) ON auth.users TO service_role;

COMMIT;
