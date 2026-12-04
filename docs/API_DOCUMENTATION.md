# API contracts

The previous public API used /api/global/companies, /api/global/jobs, dashboard and monitoring/status. Private operations required Supabase credentials or an admin token. Separate /api/companies and /api/jobs routes returned data from a different collector. The rebuild gives these paths one PostgreSQL-backed meaning. FastAPI publishes the exact validation schema in /openapi.json on its API port.
