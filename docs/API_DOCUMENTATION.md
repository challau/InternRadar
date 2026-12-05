# API contracts

The previous public API used /api/global/companies, /api/global/jobs, dashboard and monitoring/status. Private operations required Supabase credentials or an admin token. Separate /api/companies and /api/jobs routes returned data from a different collector. The rebuild gives these paths one PostgreSQL-backed meaning. FastAPI publishes the exact validation schema in /openapi.json on its API port.

## Rebuilt HTTP API

All routes below use the /api prefix. The Next.js proxy supplies a Bearer credential. Direct clients must send their own. Health is public. Member reads and personal writes are authorized by profile. Operator privileges are required for catalog changes and scheduling.

| Method and route | Inputs and result |
| --- | --- |
| GET /health | Verifies database and migration access. |
| GET /dashboard | Eight real metrics. Tracked companies is per user. Newly discovered means first observed within 24 hours. |
| GET /companies | q searches name or country. tracked=true limits results to your profile. |
| POST /companies | Operator supplies name, website, optional country and career_url. Returns ID, HTTP 201. |
| GET /companies/{id} | Company metadata, provider, board ID, tracking, schedule and latest outcome. |
| POST /companies/{id}/discover | Operator checks the recorded company website for an official board. Returns the discovery status and message. |
| POST /companies/{id}/source | Operator supplies career_url for an unconnected company. Checks supported board syntax and ownership conflicts. A subsequent successful scan confirms availability. |
| POST or DELETE /companies/{id}/track | Adds or removes a personal subscription idempotently. Returns HTTP 204. |
| GET /jobs or POST /jobs/search | Same filters via query string or JSON. q, company, company_id, location, country, kind, mode, experience, status and posted_since (ISO date). Default status is active. Use status=all for history. |
| GET /jobs/{id} | Normalized payload, employer, source, status and observation times. |
| GET /monitoring/status | Searchable list of supported boards, enabled state, schedule and latest scan. |
| GET /monitoring/logs | Most recent attempts first. Optional company_id. |
| POST /monitoring/start, /monitoring/stop, /monitoring/scan-now, /monitoring/retry | Operator supplies company_id and optional interval_minutes. HTTP 202 acknowledges the schedule change. Read logs to see the outcome. |
| GET or PATCH /settings | Current profile or update notifications_enabled. |
| GET /notifications | Personal new-job notifications, newest first. |
| POST /notifications/{id}/read | Marks one of the authenticated user's notifications read. |
| POST or DELETE /session | Next.js endpoint to validate a profile token or clear the local session cookie. |

Lists return items, total, page and limit. Page numbers start at 1, the default page size is 24 and the maximum is 100. Missing records return 404. Invalid fields return 422, conflicting source ownership or invalid scan state returns 409, missing or invalid credentials return 401 and operator-only actions return 403 for members. Active provider cooldowns return 429. Database unavailability returns 503. Errors use detail, including structured Pydantic validation details. OpenAPI is generated directly from the FastAPI route definitions.
