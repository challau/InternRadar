# Architecture

The original React/Vite site called an Express server, which proxied public reads to Supabase or used configured database clients. Its scheduled Edge Function ran separately from the browser. See PROJECT_AUDIT.md for the original routes and integration gaps.

The rebuild uses Next.js App Router, TypeScript and Tailwind for UI, FastAPI for HTTP, PostgreSQL for durable data and APScheduler for background dispatch. Provider fetching and normalization reuse the existing JavaScript connectors through a bounded worker subprocess. The local launcher starts the API, worker and web server together.
