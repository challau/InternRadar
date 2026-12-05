CREATE TABLE users (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL UNIQUE,
 notifications_enabled boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE companies (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL, website text, country text,
 career_url text, provider text, board_id text, india_watchlist boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(), CHECK ((provider IS NULL) = (board_id IS NULL))
);
CREATE UNIQUE INDEX companies_name ON companies(lower(name));
CREATE UNIQUE INDEX companies_source ON companies(provider,lower(board_id)) WHERE provider IS NOT NULL;
CREATE TABLE user_companies (
 user_id bigint REFERENCES users ON DELETE CASCADE, company_id bigint REFERENCES companies ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(user_id,company_id)
);
CREATE TABLE monitoring_config (
 company_id bigint PRIMARY KEY REFERENCES companies, enabled boolean NOT NULL DEFAULT false,
 interval_minutes integer NOT NULL DEFAULT 15 CHECK(interval_minutes BETWEEN 15 AND 10080),
 next_scan timestamptz, last_success timestamptz, failures integer NOT NULL DEFAULT 0,
 retry_after timestamptz, lease uuid, lease_until timestamptz
);
CREATE INDEX due_scans ON monitoring_config(next_scan) WHERE enabled;
CREATE TABLE monitoring_logs (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies,
 token uuid NOT NULL UNIQUE, status text NOT NULL CHECK(status IN ('running','success','failed')),
 started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz, duration_ms integer,
 found integer, added integer, updated integer, closed integer, error text
);
CREATE INDEX company_logs ON monitoring_logs(company_id,id DESC);
CREATE TABLE jobs (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, company_id bigint NOT NULL REFERENCES companies,
 provider text NOT NULL, external_id text NOT NULL, payload jsonb NOT NULL,
 status text NOT NULL CHECK(status IN ('active','closed')), misses integer NOT NULL DEFAULT 0,
 first_seen timestamptz NOT NULL DEFAULT now(), last_seen timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(company_id,provider,external_id)
);
CREATE INDEX job_search ON jobs(status,company_id,first_seen DESC);
CREATE INDEX job_title_search ON jobs USING gin(to_tsvector('simple',payload->>'title'));
CREATE TABLE notifications (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, user_id bigint NOT NULL REFERENCES users ON DELETE CASCADE,
 job_id bigint NOT NULL REFERENCES jobs, created_at timestamptz NOT NULL DEFAULT now(), read_at timestamptz,
 UNIQUE(user_id,job_id)
);
CREATE INDEX user_notifications ON notifications(user_id,id DESC);
