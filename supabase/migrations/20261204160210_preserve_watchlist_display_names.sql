UPDATE public.companies AS c
SET name = w.name
FROM public.india_company_watchlist AS w
WHERE c.id = w.company_id
  AND c.name <> w.name
  AND lower(c.name) = lower(w.name);
