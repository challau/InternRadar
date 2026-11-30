BEGIN;

ALTER TABLE public.company_sources ALTER COLUMN poll_interval_minutes SET DEFAULT 60;

-- Preserve deliberately disabled sources and whole-feed retry backoff.
UPDATE public.company_sources
SET poll_interval_minutes = 60,
    next_sync_at = CASE
      WHEN failure_count = 0 THEN least(coalesce(next_sync_at, now()),
        coalesce(last_successful_at + interval '1 hour', now()))
      ELSE next_sync_at
    END
WHERE monitoring_enabled AND poll_interval_minutes > 60;

CREATE TEMP TABLE internradar_seed_boards (
  name text NOT NULL, website text, provider text NOT NULL, board_id text NOT NULL, careers_url text NOT NULL
) ON COMMIT DROP;

-- Previously tracked official employer boards included in the initial monitoring rollout.
INSERT INTO internradar_seed_boards VALUES
  ('Stripe', 'https://stripe.com', 'greenhouse', 'stripe', 'https://job-boards.greenhouse.io/stripe'),
  ('Figma', 'https://www.figma.com', 'greenhouse', 'figma', 'https://job-boards.greenhouse.io/figma'),
  ('Databricks', 'https://www.databricks.com', 'greenhouse', 'databricks', 'https://job-boards.greenhouse.io/databricks'),
  ('Cloudflare', 'https://www.cloudflare.com', 'greenhouse', 'cloudflare', 'https://job-boards.greenhouse.io/cloudflare'),
  ('Verkada', 'https://www.verkada.com', 'greenhouse', 'verkada', 'https://job-boards.greenhouse.io/verkada'),
  ('Razorpay', 'https://razorpay.com', 'greenhouse', 'razorpaysoftwareprivatelimited', 'https://job-boards.greenhouse.io/razorpaysoftwareprivatelimited'),
  ('CRED', 'https://cred.club', 'lever', 'cred', 'https://jobs.lever.co/cred'),
  ('Paytm', 'https://paytm.com', 'lever', 'paytm', 'https://jobs.lever.co/paytm'),
  ('Glance', 'https://glance.com', 'greenhouse', 'glance', 'https://job-boards.greenhouse.io/glance'),
  ('Mindtickle', 'https://www.mindtickle.com', 'lever', 'mindtickle', 'https://jobs.lever.co/mindtickle'),
  ('Vercel', 'https://vercel.com', 'greenhouse', 'vercel', 'https://job-boards.greenhouse.io/vercel'),
  ('CarGurus', NULL, 'greenhouse', 'ecjobb', 'https://job-boards.greenhouse.io/ecjobb'),
  ('Formlabs', NULL, 'greenhouse', 'formlabsinternships', 'https://job-boards.greenhouse.io/formlabsinternships'),
  ('WPP Media', NULL, 'greenhouse', 'wppmedia', 'https://job-boards.greenhouse.io/wppmedia'),
  ('Eulerity', NULL, 'greenhouse', 'eulerity', 'https://job-boards.greenhouse.io/eulerity'),
  ('Superchat', NULL, 'greenhouse', 'superchat', 'https://job-boards.greenhouse.io/superchat'),
  ('Crest Industries', NULL, 'lever', 'crestoperations', 'https://jobs.lever.co/crestoperations'),
  ('Perpay', NULL, 'greenhouse', 'perpay', 'https://job-boards.greenhouse.io/perpay'),
  ('Brevo', NULL, 'lever', 'brevo', 'https://jobs.lever.co/brevo'),
  ('Match Group', NULL, 'lever', 'matchgroup', 'https://jobs.lever.co/matchgroup'),
  ('Walker Consultants', NULL, 'lever', 'walkerconsultants', 'https://jobs.lever.co/walkerconsultants'),
  ('Faraday Future', NULL, 'greenhouse', 'faradayfuture', 'https://job-boards.greenhouse.io/faradayfuture'),
  ('Human Rights Watch', NULL, 'greenhouse', 'humanrightswatch', 'https://job-boards.greenhouse.io/humanrightswatch'),
  ('Aleph', NULL, 'lever', 'aleph', 'https://jobs.lever.co/aleph'),
  ('NetEase Games', NULL, 'greenhouse', 'neteasegames', 'https://job-boards.greenhouse.io/neteasegames'),
  ('Temus', NULL, 'greenhouse', 'temus', 'https://job-boards.greenhouse.io/temus'),
  ('Drivetrain', NULL, 'lever', 'drivetrain', 'https://jobs.lever.co/drivetrain'),
  ('Palantir', NULL, 'lever', 'palantir', 'https://jobs.lever.co/palantir'),
  ('Motion Ventures', NULL, 'greenhouse', 'motionventures', 'https://job-boards.greenhouse.io/motionventures'),
  ('EQ Bank', NULL, 'lever', 'eqbank', 'https://jobs.lever.co/eqbank'),
  ('Brunswick Group', NULL, 'greenhouse', 'brunswickgroup', 'https://job-boards.greenhouse.io/brunswickgroup'),
  ('KnowBe4', NULL, 'greenhouse', 'knowbe4', 'https://job-boards.greenhouse.io/knowbe4'),
  ('ALX Africa', NULL, 'greenhouse', 'alxafrica', 'https://job-boards.greenhouse.io/alxafrica'),
  ('GoMaterials', NULL, 'lever', 'gomaterials', 'https://jobs.lever.co/gomaterials'),
  ('Point72', NULL, 'greenhouse', 'point72', 'https://job-boards.greenhouse.io/point72'),
  ('ShyftLabs', NULL, 'lever', 'shyftlabs', 'https://jobs.lever.co/shyftlabs'),
  ('Veepee', NULL, 'lever', 'veepee', 'https://jobs.lever.co/veepee'),
  ('Guidepoint', NULL, 'greenhouse', 'guidepoint', 'https://job-boards.greenhouse.io/guidepoint'),
  ('Hevo Data', NULL, 'lever', 'hevodata', 'https://jobs.lever.co/hevodata'),
  ('Merkle Science', NULL, 'lever', 'merklescience', 'https://jobs.lever.co/merklescience'),
  ('JobTwine', NULL, 'lever', 'jobtwine', 'https://jobs.lever.co/jobtwine'),
  ('Sprinto', NULL, 'lever', 'Sprinto', 'https://jobs.lever.co/Sprinto'),
  ('Enterpret', NULL, 'greenhouse', 'enterpret', 'https://job-boards.greenhouse.io/enterpret'),
  ('Instawork', NULL, 'greenhouse', 'instawork', 'https://job-boards.greenhouse.io/instawork'),
  ('Josys', NULL, 'ashby', 'josys', 'https://jobs.ashbyhq.com/josys'),
  ('Meraki Labs', NULL, 'ashby', 'Meraki-Labs', 'https://jobs.ashbyhq.com/Meraki-Labs'),
  ('Evaratus', NULL, 'ashby', 'evaratus', 'https://jobs.ashbyhq.com/evaratus'),
  ('Composio', NULL, 'ashby', 'composio', 'https://jobs.ashbyhq.com/composio');

INSERT INTO public.companies (name, website, careers_url)
SELECT seed.name, seed.website, seed.careers_url
FROM internradar_seed_boards AS seed
WHERE NOT EXISTS (
  SELECT 1 FROM public.companies AS company WHERE lower(company.name) = lower(seed.name)
)
ON CONFLICT (name) DO NOTHING;

WITH matched AS (
  SELECT DISTINCT ON (seed.name) company.id, seed.website, seed.careers_url
  FROM internradar_seed_boards AS seed
  JOIN public.companies AS company ON lower(company.name) = lower(seed.name)
  ORDER BY seed.name, (company.name = seed.name) DESC, company.id
)
UPDATE public.companies AS company
SET website = coalesce(nullif(trim(company.website), ''), matched.website),
    careers_url = coalesce(nullif(trim(company.careers_url), ''), matched.careers_url)
FROM matched
WHERE matched.id = company.id;

INSERT INTO public.company_sources (
  company_id, provider, board_id, career_url, poll_interval_minutes, next_sync_at
)
SELECT company.id, seed.provider, seed.board_id, seed.careers_url, 60, now()
FROM internradar_seed_boards AS seed
CROSS JOIN LATERAL (
  SELECT id FROM public.companies
  WHERE lower(name) = lower(seed.name)
  ORDER BY (name = seed.name) DESC, id
  LIMIT 1
) AS company
ON CONFLICT (provider, board_id) DO NOTHING;

-- Enroll the existing directory once. Individual job checks begin after a compatible source is found.
DO $enroll$
DECLARE
  cursor_id bigint := 0;
  result jsonb;
BEGIN
  LOOP
    result := public.enqueue_company_directory(cursor_id, 1000);
    EXIT WHEN (result->>'done')::boolean;
    IF (result->>'last_company_id')::bigint <= cursor_id THEN
      RAISE EXCEPTION 'Company enrollment cursor did not advance';
    END IF;
    cursor_id := (result->>'last_company_id')::bigint;
  END LOOP;
END
$enroll$;

CREATE FUNCTION public.enqueue_added_directory_company()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  candidate_name text := trim(regexp_replace(normalize(NEW.name, NFKC), '[[:space:]]+', ' ', 'g'));
  has_website boolean := nullif(trim(NEW.website), '') IS NOT NULL;
BEGIN
  IF (TG_OP = 'UPDATE' AND NEW.website IS NOT DISTINCT FROM OLD.website)
    OR char_length(candidate_name) NOT BETWEEN 2 AND 120
    OR EXISTS (SELECT 1 FROM public.company_sources WHERE company_id = NEW.id) THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.company_discovery_requests AS request (
    search_name, lookup_key, company_id, priority, status, message
  ) VALUES (
    candidate_name, lower(candidate_name), NEW.id, 10,
    CASE WHEN has_website THEN 'queued' ELSE 'needs_review' END,
    CASE WHEN NOT has_website THEN 'No official website is listed for this company.' END
  )
  ON CONFLICT (lookup_key) DO UPDATE
    SET status = 'queued', attempts = 0, next_attempt_at = now(), updated_at = now(), message = NULL
    WHERE has_website AND request.company_id = NEW.id
      AND request.status IN ('needs_review', 'unsupported', 'failed');

  RETURN NEW;
END
$function$;

REVOKE ALL ON FUNCTION public.enqueue_added_directory_company() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_added_directory_company() TO service_role;

CREATE TRIGGER internradar_enqueue_directory_change
AFTER INSERT OR UPDATE OF website ON public.companies
FOR EACH ROW EXECUTE FUNCTION public.enqueue_added_directory_company();

COMMIT;
