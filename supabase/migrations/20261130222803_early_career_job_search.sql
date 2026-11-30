BEGIN;

CREATE FUNCTION public.early_career_job_type(p_job public.jobs) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT SET search_path = ''
AS $function$
  SELECT CASE
    WHEN p_job.title ~* '\m(?:internship|intern|co[- ]op) (?:program )?(?:manager|coordinator|recruiter)\M' THEN NULL
    WHEN p_job.experience_min_years > 2 OR p_job.experience_level = 'senior'
      OR p_job.title ~* '\m(?:senior|sr\.?|principal|director|chief|head of|staff engineer|lead engineer)\M'
      THEN NULL
    WHEN p_job.job_type = 'internship' OR p_job.employment_type = 'internship'
      OR (p_job.experience_level IN ('student', 'unknown') AND p_job.title ~* '\m(?:interns?|internships?|co[- ]op)\M')
      THEN 'internship'
    WHEN p_job.job_type = 'apprenticeship' THEN NULL
    WHEN p_job.job_type = 'graduate' THEN 'graduate'
    WHEN p_job.job_type = 'fresher' OR p_job.experience_level IN ('fresher','entry')
      OR p_job.experience_min_years BETWEEN 0 AND 2
      OR p_job.title ~* '\m(?:freshers?|junior|entry[- ]level|early[- ]career|new[- ]grad(?:s|uates?)?|graduate (?:engineer|trainee|associate|program|scheme)|university graduate|(?:engineer|developer) I)\M'
      THEN 'fresher'
  END;
$function$;

REVOKE ALL ON FUNCTION public.early_career_job_type(public.jobs) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.early_career_job_type(public.jobs) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.search_global_jobs(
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
    SELECT j.id, j.posted_at, j.last_verified_at, opportunity.kind,
      CASE WHEN params.terms IS NOT NULL AND coalesce(p_sort, 'relevance') = 'relevance'
        THEN ts_rank_cd(j.global_search_document, params.terms) ELSE 0 END AS rank
    FROM public.jobs j CROSS JOIN params
    CROSS JOIN LATERAL (
      SELECT CASE WHEN p_job_type IN ('early_career','early_career_internship','early_career_fresher')
        THEN public.early_career_job_type(j) END AS kind
    ) opportunity
    WHERE j.is_verified AND j.status = 'active' AND j.last_verified_at >= now() - interval '7 days'
      AND (params.terms IS NULL OR j.global_search_document @@ params.terms
        OR (p_job_type LIKE 'early_career%' AND numnode(params.terms) = 0))
      AND (p_company_id IS NULL OR j.company_id = (SELECT c.id FROM public.companies c WHERE c.id::text = p_company_id))
      AND (p_country IS NULL OR lower(j.country) = lower(p_country) OR j.countries @> ARRAY[p_country])
      AND (p_city IS NULL OR strpos(lower(coalesce(j.location_text, '')), lower(p_city)) > 0)
      AND (p_job_type IS NULL OR j.job_type = p_job_type OR (
        (j.application_deadline IS NULL OR j.application_deadline > now())
        AND CASE p_job_type
          WHEN 'early_career' THEN opportunity.kind IS NOT NULL
          WHEN 'early_career_internship' THEN opportunity.kind = 'internship'
          WHEN 'early_career_fresher' THEN opportunity.kind IN ('fresher','graduate')
        END
      ))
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
    SELECT id, rank, posted_at, last_verified_at, kind FROM matches
    ORDER BY rank DESC,
      CASE WHEN p_sort = 'verified' THEN last_verified_at END DESC NULLS LAST,
      posted_at DESC NULLS LAST, last_verified_at DESC, id DESC
    LIMIT least(greatest(coalesce(p_limit, 25), 1), 50)
    OFFSET least(greatest(coalesce(p_offset, 0), 0), 500000)
  )
  SELECT jsonb_build_object('total', (SELECT count(*) FROM matches), 'items', coalesce((
    SELECT jsonb_agg(public.public_job_record(j) ||
      CASE WHEN page.kind IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('opportunity_type', page.kind) END
      ORDER BY page.rank DESC,
      CASE WHEN p_sort = 'verified' THEN page.last_verified_at END DESC NULLS LAST,
      page.posted_at DESC NULLS LAST, page.last_verified_at DESC, page.id DESC)
    FROM page JOIN public.jobs j ON j.id = page.id
  ), '[]'::jsonb));
$function$;

COMMIT;
