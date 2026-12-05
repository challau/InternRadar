# Database schema

The existing hosted public schema and Supabase Auth tables belong to the original application. Existing deployments can keep using the dated supabase/migrations history. The rebuild uses a separate radar schema on PostgreSQL with additive, versioned migrations. No existing table is dropped.

## Local radar schema

| Entity | Relationships and constraints |
| --- | --- |
| migrations | Primary key on migration filename, application timestamp. A transaction-scoped advisory lock serializes migration and seed runs. |
| users | Unique profile name. Stores notification preference and creation time. Authentication secrets are supplied outside the database. |
| companies | Case-insensitive unique company name. Nullable website, country, career URL, provider and external board ID. A connected provider/board pair identifies one employer. india_watchlist preserves imported membership. |
| user_companies | Composite primary key on user and company with foreign keys and subscription timestamp. |
| monitoring_config | One row per company with enabled state, interval, next due time, previous success, failure counter, retry floor, lease token and expiry. Partial index on due enabled rows. |
| monitoring_logs | One row per attempt with unique lease token, status, start/end times, duration, counters and error. Indexed by company and descending ID. Missing counters on a failed scan mean no authoritative snapshot. |
| jobs | Foreign key to company and unique (company_id, provider, external_id). Stores normalized JSONB, first/last observation, update time, status and consecutive missing count. |
| notifications | User and job foreign keys, unique pair, creation time and optional read time. Indexed for personal inbox reads. |

Catalog rows are a snapshot of the existing directory, enriched with the user's India CSV. Nullable country and website fields represent missing metadata. Stored board URLs identify candidates that previously passed the old integration. Live results are collected separately on each installation. Local IDs belong to the new database. Re-running migrations preserves records and tracking settings.
