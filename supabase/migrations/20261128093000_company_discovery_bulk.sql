BEGIN;

ALTER TABLE public.company_discovery_requests
  ADD COLUMN priority smallint NOT NULL DEFAULT 100 CHECK (priority BETWEEN 0 AND 100);

CREATE INDEX company_discovery_queued_priority_idx ON public.company_discovery_requests (priority DESC, next_attempt_at)
  WHERE status = 'queued';
CREATE INDEX company_discovery_running_priority_idx ON public.company_discovery_requests (priority DESC, lease_until)
  WHERE status = 'running';

CREATE FUNCTION public.enqueue_company_directory(
  p_after_id bigint DEFAULT 0,
  p_batch_size integer DEFAULT 500
)
RETURNS jsonb
LANGUAGE sql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $function$
  WITH config AS (
    SELECT greatest(coalesce(p_after_id, 0), 0) AS after_id,
      greatest(1, least(coalesce(p_batch_size, 500), 1000)) AS batch_size
  ), batch AS MATERIALIZED (
    SELECT company.id, company.name, company.website,
      trim(regexp_replace(normalize(company.name, NFKC), '[[:space:]]+', ' ', 'g')) AS search_name
    FROM public.companies AS company
    WHERE company.id > (SELECT after_id FROM config)
    ORDER BY company.id
    LIMIT (SELECT batch_size FROM config)
  ), inserted AS (
    INSERT INTO public.company_discovery_requests (search_name, lookup_key, company_id, priority, status, message)
    SELECT batch.search_name, lower(batch.search_name), batch.id, 10,
      CASE WHEN nullif(trim(batch.website), '') IS NULL THEN 'needs_review' ELSE 'queued' END,
      CASE WHEN nullif(trim(batch.website), '') IS NULL THEN 'There is no official website in the directory. An on-demand discovery search or an administrator can review this company.' END
    FROM batch
    WHERE char_length(batch.search_name) BETWEEN 2 AND 120
      AND NOT EXISTS (SELECT 1 FROM public.company_sources AS source WHERE source.company_id = batch.id)
    ORDER BY batch.id
    ON CONFLICT (lookup_key) DO NOTHING
    RETURNING status
  ), summary AS (
    SELECT count(*) AS scanned, coalesce(max(batch.id), (SELECT after_id FROM config)) AS last_company_id
    FROM batch
  )
  SELECT jsonb_build_object(
    'scanned', summary.scanned,
    'queued', (SELECT count(*) FROM inserted WHERE status = 'queued'),
    'needs_review', (SELECT count(*) FROM inserted WHERE status = 'needs_review'),
    'last_company_id', summary.last_company_id,
    'done', summary.scanned < (SELECT batch_size FROM config)
  ) FROM summary;
$function$;

REVOKE ALL ON FUNCTION public.enqueue_company_directory(bigint, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_company_directory(bigint, integer) TO service_role;

COMMIT;
