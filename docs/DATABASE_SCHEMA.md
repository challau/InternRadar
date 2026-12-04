# Database schema

The existing hosted public schema and Supabase Auth tables belong to the original application. Existing deployments can keep using the dated supabase/migrations history. The rebuild uses a separate radar schema on PostgreSQL with additive, versioned migrations. No existing table is dropped.
