BEGIN;

ALTER TABLE public.company_sources
  DROP CONSTRAINT IF EXISTS company_sources_provider_check,
  ADD CONSTRAINT company_sources_provider_check CHECK (
    provider IN ('greenhouse', 'lever', 'ashby', 'smartrecruiters', 'recruitee', 'workable', 'custom')
  ),
  ALTER COLUMN poll_interval_minutes SET DEFAULT 15,
  ADD COLUMN IF NOT EXISTS last_successful_at timestamptz,
  ADD COLUMN IF NOT EXISTS lease_token uuid,
  ADD COLUMN IF NOT EXISTS lease_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS retry_not_before_at timestamptz,
  ADD COLUMN IF NOT EXISTS feed_url text,
  ADD COLUMN IF NOT EXISTS feed_authorized boolean NOT NULL DEFAULT false;

ALTER TABLE public.company_sources
  ADD CONSTRAINT company_sources_provider_interval_check CHECK (
    poll_interval_minutes >= CASE WHEN provider IN ('smartrecruiters', 'custom') THEN 60 ELSE 15 END
  ),
  ADD CONSTRAINT company_sources_custom_feed_check CHECK (
    (provider = 'custom' AND feed_authorized AND feed_url IS NOT NULL AND feed_url ~ '^https://')
    OR (provider <> 'custom' AND feed_url IS NULL AND NOT feed_authorized)
  );

UPDATE public.company_sources AS source
SET last_successful_at = COALESCE(
  (SELECT max(log.created_at)
   FROM public.monitoring_logs AS log WHERE log.source_id = source.id AND log.event_type = 'sync'),
  CASE WHEN source.connection_status = 'connected' THEN source.last_checked_at END,
  source.verified_at
)
WHERE source.last_successful_at IS NULL AND source.is_verified;

DROP INDEX IF EXISTS public.company_sources_due_sync_idx;
CREATE INDEX company_sources_due_sync_idx ON public.company_sources (next_sync_at, id)
  WHERE monitoring_enabled AND next_sync_at IS NOT NULL;

ALTER TABLE public.jobs
  DROP CONSTRAINT IF EXISTS jobs_job_type_check,
  DROP CONSTRAINT IF EXISTS jobs_status_check,
  DROP CONSTRAINT IF EXISTS jobs_application_url_check,
  ADD CONSTRAINT jobs_job_type_check CHECK (
    job_type IN ('internship', 'fresher', 'graduate', 'full_time', 'part_time', 'contract', 'apprenticeship', 'unknown')
  ),
  ADD CONSTRAINT jobs_status_check CHECK (status IN ('active', 'closed', 'expired', 'unknown')),
  ADD CONSTRAINT jobs_application_url_check CHECK (
    application_url ~ '^https://[a-zA-Z0-9][a-zA-Z0-9.-]*/[^[:space:]]+$'
  ),
  ADD COLUMN IF NOT EXISTS original_title text,
  ADD COLUMN IF NOT EXISTS source_platform text,
  ADD COLUMN IF NOT EXISTS job_category text NOT NULL DEFAULT 'other',
  ADD COLUMN IF NOT EXISTS experience_level text NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS countries text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS source_payload jsonb NOT NULL DEFAULT '{}';

UPDATE public.jobs AS job
SET original_title = job.title,
    source_platform = source.provider,
    countries = CASE
      WHEN job.country IS NULL OR job.country = 'Multiple countries' THEN '{}'::text[]
      ELSE ARRAY[job.country]
    END,
    experience_level = CASE
      WHEN job.job_type = 'internship' THEN 'student'
      WHEN job.job_type IN ('fresher', 'graduate') THEN 'fresher'
      ELSE 'unknown'
    END
FROM public.company_sources AS source
WHERE source.id = job.source_id AND job.original_title IS NULL;

ALTER TABLE public.jobs
  ALTER COLUMN original_title SET NOT NULL,
  ALTER COLUMN source_platform SET NOT NULL,
  ADD CONSTRAINT jobs_experience_level_check CHECK (
    experience_level IN ('student', 'fresher', 'entry', 'mid', 'senior', 'unknown')
  );

CREATE INDEX jobs_active_deadline_idx ON public.jobs (application_deadline, id)
  WHERE status = 'active' AND application_deadline IS NOT NULL;

ALTER TABLE public.monitoring_logs
  DROP CONSTRAINT IF EXISTS monitoring_logs_event_type_check,
  ADD CONSTRAINT monitoring_logs_event_type_check CHECK (
    event_type IN ('sync', 'failure', 'new', 'updated', 'closed', 'expired')
  );

CREATE FUNCTION public.claim_radar_sources(
  p_now timestamptz, p_source_id bigint, p_lease_token uuid, p_limit integer
)
RETURNS SETOF public.company_sources
LANGUAGE sql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
  WITH due AS (
    SELECT source.id
    FROM public.company_sources AS source
    WHERE p_lease_token IS NOT NULL
      AND (source.lease_expires_at IS NULL OR source.lease_expires_at <= p_now)
      AND (source.retry_not_before_at IS NULL OR source.retry_not_before_at <= p_now)
      AND (
        (p_source_id IS NULL AND source.monitoring_enabled AND source.next_sync_at <= p_now)
        OR (p_source_id = source.id AND (
          source.last_checked_at IS NULL OR source.last_checked_at <= p_now - interval '30 seconds'
        ))
      )
    ORDER BY source.next_sync_at NULLS FIRST, source.id
    LIMIT least(greatest(coalesce(p_limit, 1), 1), 4)
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.company_sources AS source
  SET lease_token = p_lease_token, lease_expires_at = p_now + interval '5 minutes'
  FROM due
  WHERE source.id = due.id
  RETURNING source.*;
$function$;

CREATE FUNCTION public.reconcile_radar_source(
  p_source_id bigint, p_lease_token uuid, p_checked_at timestamptz, p_records jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  source public.company_sources%ROWTYPE;
  company public.companies%ROWTYPE;
  active_count bigint;
  added_count bigint;
  updated_count bigint;
  closed_count bigint;
BEGIN
  SELECT * INTO source FROM public.company_sources WHERE id = p_source_id FOR UPDATE;
  IF NOT FOUND OR p_lease_token IS NULL OR source.lease_token IS DISTINCT FROM p_lease_token
      OR source.lease_expires_at IS NULL OR source.lease_expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'Career source synchronization lease is no longer valid';
  END IF;
  IF jsonb_typeof(p_records) IS DISTINCT FROM 'array' OR jsonb_array_length(p_records) > 10000 THEN
    RAISE EXCEPTION 'Invalid jobs snapshot';
  END IF;

  SELECT * INTO STRICT company FROM public.companies WHERE id = source.company_id;
  WITH submitted AS MATERIALIZED (
    SELECT *
    FROM jsonb_to_recordset(p_records) AS row(
      external_job_id text, title text, original_title text, description text,
      location_text text, city text, state text, country text, countries text[],
      job_type text, employment_type text, experience_level text, job_category text,
      work_mode text, experience_min_years numeric, experience_max_years numeric,
      experience_text text, salary_text text, graduation_year integer,
      posted_at timestamptz, application_deadline timestamptz, application_url text,
      status text, source_payload jsonb
    )
  ),
  prepared AS MATERIALIZED (
    SELECT submitted.*,
      CASE
        WHEN prior.id IS NULL THEN 'new'
        WHEN ROW(
          submitted.title, submitted.original_title, submitted.description, submitted.location_text,
          submitted.city, submitted.state, submitted.country, submitted.countries, submitted.job_type,
          submitted.employment_type, submitted.experience_level, submitted.job_category, submitted.work_mode,
          submitted.experience_min_years, submitted.experience_max_years, submitted.experience_text,
          submitted.salary_text, submitted.graduation_year, submitted.posted_at, submitted.application_deadline,
          submitted.application_url, submitted.status, company.name, company.website
        ) IS DISTINCT FROM ROW(
          prior.title, prior.original_title, prior.description, prior.location_text,
          prior.city, prior.state, prior.country, prior.countries, prior.job_type,
          prior.employment_type, prior.experience_level, prior.job_category, prior.work_mode,
          prior.experience_min_years, prior.experience_max_years, prior.experience_text,
          prior.salary_text, prior.graduation_year, prior.posted_at, prior.application_deadline,
          prior.application_url, prior.status, prior.company_name, prior.company_website
        ) OR NOT prior.is_verified THEN 'updated'
      END AS delta,
      CASE WHEN prior.updated_at > p_checked_at - interval '1 day' THEN prior.change_status END AS recent_change,
      prior.updated_at AS previous_update
    FROM submitted
    LEFT JOIN public.jobs AS prior ON prior.source_id = p_source_id AND prior.external_job_id = submitted.external_job_id
  ),
  upserted AS (
    INSERT INTO public.jobs(
      source_id, company_id, external_job_id, company_name, company_website, source_platform,
      title, original_title, description, location_text, city, state, country, countries,
      job_type, employment_type, experience_level, job_category, work_mode,
      experience_min_years, experience_max_years, experience_text, salary_text, graduation_year,
      posted_at, application_deadline, application_url, status, source_payload, is_verified,
      last_verified_at, change_status, created_at, updated_at
    )
    SELECT p_source_id, company.id, item.external_job_id, company.name, company.website, source.provider,
      item.title, item.original_title, item.description, item.location_text, item.city, item.state, item.country, item.countries,
      item.job_type, item.employment_type, item.experience_level, item.job_category, item.work_mode,
      item.experience_min_years, item.experience_max_years, item.experience_text, item.salary_text, item.graduation_year,
      item.posted_at, item.application_deadline, item.application_url, item.status, item.source_payload, true,
      p_checked_at, coalesce(item.delta, item.recent_change), p_checked_at,
      CASE WHEN item.delta IS NULL THEN item.previous_update ELSE p_checked_at END
    FROM prepared AS item
    ON CONFLICT (source_id, external_job_id) DO UPDATE SET
      company_name = excluded.company_name,
      company_website = excluded.company_website,
      title = excluded.title,
      original_title = excluded.original_title,
      description = excluded.description,
      location_text = excluded.location_text,
      city = excluded.city,
      state = excluded.state,
      country = excluded.country,
      countries = excluded.countries,
      job_type = excluded.job_type,
      employment_type = excluded.employment_type,
      experience_level = excluded.experience_level,
      job_category = excluded.job_category,
      work_mode = excluded.work_mode,
      experience_min_years = excluded.experience_min_years,
      experience_max_years = excluded.experience_max_years,
      experience_text = excluded.experience_text,
      salary_text = excluded.salary_text,
      graduation_year = excluded.graduation_year,
      posted_at = excluded.posted_at,
      application_deadline = excluded.application_deadline,
      application_url = excluded.application_url,
      status = excluded.status,
      source_payload = excluded.source_payload,
      is_verified = true,
      last_verified_at = excluded.last_verified_at,
      change_status = excluded.change_status,
      updated_at = excluded.updated_at
    RETURNING status
  ),
  closed AS (
    UPDATE public.jobs AS job
    SET status = CASE WHEN job.application_deadline <= p_checked_at THEN 'expired' ELSE 'closed' END,
        change_status = NULL,
        updated_at = p_checked_at
    WHERE job.source_id = p_source_id AND job.status = 'active'
      AND NOT EXISTS (SELECT 1 FROM submitted WHERE submitted.external_job_id = job.external_job_id)
    RETURNING job.title, job.status
  ),
  logged AS (
    INSERT INTO public.monitoring_logs(source_id, event_type, message, created_at)
    SELECT p_source_id, item.delta, left(company.name || ': ' || item.title, 1000), p_checked_at
    FROM prepared AS item WHERE item.delta IS NOT NULL AND item.status = 'active'
    UNION ALL
    SELECT p_source_id, closed.status, left(company.name || ': ' || closed.title, 1000), p_checked_at
    FROM closed
    UNION ALL
    SELECT p_source_id, 'expired', left(company.name || ': ' || item.title, 1000), p_checked_at
    FROM prepared AS item WHERE item.delta IS NOT NULL AND item.status = 'expired'
  )
  SELECT
    (SELECT count(*) FROM upserted WHERE status = 'active'),
    (SELECT count(*) FROM prepared WHERE delta = 'new' AND status = 'active'),
    (SELECT count(*) FROM prepared WHERE delta = 'updated' AND status = 'active'),
    (SELECT count(*) FROM closed)
  INTO active_count, added_count, updated_count, closed_count;

  UPDATE public.company_sources
  SET connection_status = 'connected',
      is_verified = true,
      verified_at = coalesce(source.verified_at, p_checked_at),
      last_successful_at = p_checked_at,
      last_checked_at = p_checked_at,
      next_sync_at = CASE WHEN source.monitoring_enabled THEN
        greatest(p_checked_at, clock_timestamp()) + make_interval(mins => source.poll_interval_minutes)
      END,
      failure_count = 0,
      last_error = NULL,
      retry_not_before_at = NULL,
      lease_token = NULL,
      lease_expires_at = NULL,
      updated_at = p_checked_at
  WHERE id = p_source_id;

  INSERT INTO public.monitoring_logs (source_id, event_type, message, created_at)
  VALUES (p_source_id, 'sync', left(company.name || ': verified ' || active_count || ' active listings', 1000), p_checked_at);

  RETURN jsonb_build_object(
    'checkedAt', to_char(p_checked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'active', active_count, 'added', added_count, 'updated', updated_count, 'closed', closed_count
  );
END;
$function$;

CREATE FUNCTION public.fail_radar_source(
  p_source_id bigint, p_lease_token uuid, p_checked_at timestamptz,
  p_message text, p_retry_after_seconds integer DEFAULT 0
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  source public.company_sources%ROWTYPE;
  retry_at timestamptz;
  next_at timestamptz;
BEGIN
  SELECT * INTO source FROM public.company_sources WHERE id = p_source_id FOR UPDATE;
  IF NOT FOUND OR p_lease_token IS NULL OR source.lease_token IS DISTINCT FROM p_lease_token THEN RETURN false; END IF;
  next_at := greatest(p_checked_at, clock_timestamp()) + make_interval(
    mins => greatest(source.poll_interval_minutes,
      least(1440, source.poll_interval_minutes * (1 << least(source.failure_count, 8))))
  );
  IF p_retry_after_seconds > 0 THEN
    retry_at := greatest(p_checked_at, clock_timestamp()) + make_interval(secs => p_retry_after_seconds);
    next_at := greatest(next_at, retry_at);
  END IF;

  UPDATE public.company_sources
  SET connection_status = 'failed',
      last_checked_at = p_checked_at,
      next_sync_at = CASE WHEN source.monitoring_enabled THEN next_at END,
      failure_count = least(2147483646, source.failure_count) + 1,
      last_error = left(p_message, 1000),
      retry_not_before_at = retry_at,
      lease_token = NULL,
      lease_expires_at = NULL,
      updated_at = p_checked_at
  WHERE id = p_source_id;

  INSERT INTO public.monitoring_logs(source_id, event_type, message, created_at)
  VALUES (p_source_id, 'failure', left(coalesce(p_message, 'Source synchronization failed.'), 1000), p_checked_at);

  RETURN true;
END;
$function$;

CREATE FUNCTION public.expire_radar_deadlines(p_now timestamptz)
RETURNS bigint
LANGUAGE sql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
  WITH due AS (
    SELECT id FROM public.jobs
    WHERE status = 'active' AND application_deadline <= p_now
    ORDER BY application_deadline, id LIMIT 500 FOR UPDATE SKIP LOCKED
  ), expired AS (
    UPDATE public.jobs AS job
    SET status = 'expired', change_status = NULL, updated_at = p_now
    FROM due WHERE job.id = due.id
    RETURNING job.source_id, job.company_name, job.title
  ), logged AS (
    INSERT INTO public.monitoring_logs(source_id, event_type, message, created_at)
    SELECT source_id, 'expired', left(company_name || ': ' || title, 1000), p_now FROM expired
  )
  SELECT count(*) FROM expired;
$function$;

REVOKE ALL ON FUNCTION
  public.claim_radar_sources(timestamptz, bigint, uuid, integer),
  public.reconcile_radar_source(bigint, uuid, timestamptz, jsonb),
  public.fail_radar_source(bigint, uuid, timestamptz, text, integer),
  public.expire_radar_deadlines(timestamptz)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.claim_radar_sources(timestamptz, bigint, uuid, integer),
  public.reconcile_radar_source(bigint, uuid, timestamptz, jsonb),
  public.fail_radar_source(bigint, uuid, timestamptz, text, integer),
  public.expire_radar_deadlines(timestamptz)
TO service_role;

COMMIT;
