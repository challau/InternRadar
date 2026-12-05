# Monitoring flow

The original Supabase schedule dispatched the Edge worker every minute to find hourly due boards and retry source discovery. Its India watchlist constrained the eligible companies. The rebuilt worker uses APScheduler to dispatch due PostgreSQL configuration rows. A scan can be reconstructed from the source identifier, time, outcome and counters in its monitoring log.

## Scan lifecycle

1. Four independent APScheduler slots check due work every five seconds. PostgreSQL selects one enabled, due board with FOR UPDATE SKIP LOCKED. A four-minute lease and a running log are committed before contacting the provider.
2. The worker invokes the existing Node adapter through a subprocess. Board URLs and provider IDs must agree. HTTPS requests have response-size, pagination and timeout limits. Redirects and application URLs are checked by provider. Website discovery respects robots rules and pins a checked public address.
3. The adapter normalizes original titles, stable external IDs, locations, experience, work mode, dates and employer links. A canonical application URL hash supplies an ID only when the provider omits one. Duplicate IDs or application URLs within a complete board are collapsed. The early-career filter excludes senior and internship-management roles.
4. Under the current lease, one transaction inserts new jobs, updates changed jobs, records observations, creates opted-in subscribers' notifications, finalizes the log and schedules the next scan. A worker with an expired, reassigned lease cannot overwrite a later attempt.
5. After a complete successful snapshot, one missing observation keeps a job active. Two consecutive successful observations missing it close the job. A known application deadline can close it earlier. A reappearing job keeps its ID. Failed or incomplete snapshots never advance missing counts. Newly eligible jobs create at most one notification per subscribed user.
6. Failure records the error and schedules exponential backoff from one minute to one hour. Provider Retry-After can extend this period. Optional Redis shares provider cooldowns. Pausing prevents further claims; an already running scan may finish. Expired leases can be reclaimed after a worker crash.

Use Monitoring to inspect schedules or request a check and Scan history for actual completion. The monitoring page polls every ten seconds while visible. Source outages, expired listings, boards with no eligible roles and unconnected companies produce different states.
