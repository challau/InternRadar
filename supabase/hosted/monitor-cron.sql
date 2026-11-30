BEGIN;

-- Replace PROJECT_REF with the hosted Supabase project reference before running this file.
SET LOCAL internradar.worker_url = 'https://PROJECT_REF.supabase.co/functions/v1/internradar-worker';

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
REVOKE SELECT ON TABLE net.http_request_queue FROM PUBLIC, anon, authenticated;

DO $setup$
DECLARE
  worker_url text := current_setting('internradar.worker_url');
BEGIN
  IF worker_url !~ '^https://[a-z0-9]+\.supabase\.co/functions/v1/internradar-worker$' THEN
    RAISE EXCEPTION 'Configure the deployed InternRadar worker URL before scheduling';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'internradar_worker_token') THEN
    RAISE EXCEPTION 'Run the InternRadar runtime tokens setup before scheduling';
  END IF;

  PERFORM cron.schedule(
    'internradar-career-monitor',
    '* * * * *',
    format($job$
      SELECT net.http_post(
        url := %L,
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || secret.decrypted_secret
        ),
        timeout_milliseconds := 110000
      )
      FROM vault.decrypted_secrets AS secret
      WHERE secret.name = 'internradar_worker_token';
    $job$, worker_url)
  );
END
$setup$;

COMMIT;
