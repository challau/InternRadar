# Project audit at 8562cd1

The baseline passed all 37 Node tests. The public homepage and company profiles in src/public-search.jsx used React, Vite and custom CSS. The advanced router in src/platform.jsx supplied dashboard, jobs, company profiles, monitoring, login, saved/applied jobs and settings. Both interfaces used the same URL namespace with query parameters selecting the advanced UI.

server/index.js mixed an in-memory or MongoDB collector with Express routers for Supabase. The default clone forwarded allowlisted public GET requests to a shared Edge API. A visitor could browse, but the local proxy could not fulfill account writes, changes to company monitoring or private logs without server configuration. The legacy health route described the in-memory collector even when the visible results came from Supabase. Existing tests exercised parsing and worker logic but did not run a browser against a migrated database.

server/ats-connectors.js validates provider hosts, official application links and paginated snapshots. Greenhouse, Lever, Ashby, SmartRecruiters, Recruitee and Workable have separate adapters. Custom feeds need explicit authorization. server/verified-monitor.js normalizes stable IDs, job types, locations and dates. shared/jobs.js and the older collector also normalized jobs, creating two separate ingestion paths. Legacy management and the lightweight search UI duplicated company and source presentation.

Supabase migrations define companies, company_sources, jobs, monitoring_logs, global settings, discovery requests, favorites, saved/applied jobs, notifications, and user preferences. RLS and later triggers restrict shared monitoring to the India watchlist. The scheduled Edge worker uses pg_cron, leases and SQL reconciliation. Neither Redis nor APScheduler was configured. The old polling defaults and watchlist scope differ from the new brief. Development-mode Express management could be reached without an admin token. Browser polling alone could not demonstrate scheduler health.

The rebuild retains the validated Node adapters, original SQL history, and legacy entry point. Its local PostgreSQL schema, FastAPI services and independent scheduler can be tested without altering the existing hosted database or its running hourly schedule.

## Implemented changes

The new default entry point is the Next.js/FastAPI workspace. The legacy collector remains callable through npm run legacy. The rebuild uses the existing global employer metadata, the original India CSV, and previously identified public boards. It isolates its schema from the existing hosted API, reuses provider parsing and validates role eligibility before storage. All ten requested views use the rebuilt API. There is no separate web-only copy of dashboard counts. The Node adapter suite, PostgreSQL API/worker regression suite and production-browser workflow cover separate failure boundaries.
