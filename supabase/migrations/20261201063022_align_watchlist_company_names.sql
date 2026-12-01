BEGIN;
-- A shared domain can belong to several group companies. Use the supplied employer name.
CREATE TEMP TABLE remap_watchlist ON COMMIT DROP AS
SELECT w.name,w.website,w.company_id AS old_id
FROM public.india_company_watchlist w JOIN public.companies c ON c.id=w.company_id
WHERE lower(trim(c.name))<>lower(w.name);
INSERT INTO public.companies(name,website) SELECT name,website FROM remap_watchlist
ON CONFLICT (name) DO NOTHING;
UPDATE public.india_company_watchlist w SET company_id=c.id
FROM remap_watchlist r JOIN public.companies c ON c.name=r.name WHERE w.name=r.name;
UPDATE public.company_sources SET monitoring_enabled=false WHERE company_id IN (SELECT old_id FROM remap_watchlist);
UPDATE public.company_discovery_requests SET next_attempt_at='infinity' WHERE company_id IN (SELECT old_id FROM remap_watchlist);
INSERT INTO public.company_discovery_requests(search_name,lookup_key,company_id,status,priority,next_attempt_at)
SELECT w.name,lower(trim(regexp_replace(normalize(w.name,NFKC),'[[:space:]]+',' ','g'))),w.company_id,'queued',10,now()
FROM public.india_company_watchlist w JOIN remap_watchlist r ON r.name=w.name
ON CONFLICT (lookup_key) DO UPDATE SET company_id=excluded.company_id,search_name=excluded.search_name,
  status='queued',priority=10,attempts=0,next_attempt_at=now(),lease_until=NULL,lease_token=NULL,message=NULL;
COMMIT;
