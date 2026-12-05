# Architecture

The original React/Vite site called an Express server, which proxied public reads to Supabase or used configured database clients. Its scheduled Edge Function ran separately from the browser. See PROJECT_AUDIT.md for the original routes and integration gaps.

The rebuild uses Next.js App Router, TypeScript and Tailwind for UI, FastAPI for HTTP, PostgreSQL for durable data and APScheduler for background dispatch. Provider fetching and normalization reuse the existing JavaScript connectors through a bounded worker subprocess. The local launcher starts the API, worker and web server together.

## Runtime boundaries

The browser opens a Next.js page under web/app. Components submit requests to a same-origin route handler. Only the Next.js server sees the backend URL and default operator secret. The proxy checks the local Host, Origin, and Fetch Metadata on requests. In profile-required mode it forwards the validated profile token from an HttpOnly, SameSite=Strict cookie. FastAPI authenticates each private request, and company mutations require the operator role.

FastAPI delegates catalog and job queries to backend/repository.py. SQL parameters carry user-supplied values. backend/db.py applies migrations, imports the directory and opens PostgreSQL transactions. The API and worker communicate through committed database rows. APScheduler dispatches four independent collector slots. The worker subprocess calls the same checked ATS adapters and normalization functions as the legacy application. Optional Redis coordinates cooldowns across processes. The scheduler has no dependency on a browser tab.

## Local and production operation

scripts/workspace.py supervises the web, API and scheduler processes. The development server and the built production server both use loopback networking. On first start, a private PostgreSQL instance is initialized unless DATABASE_URL points to an existing database. Initial scans rebuild job data from providers rather than importing stale job results. A direct FastAPI operator can inspect /docs on the API port printed by Uvicorn.

For an always-on installation use the production build and supervise the launcher, or run backend.api:app with Uvicorn and backend.monitor separately after migration. Give the processes the same database URL, profile keys and optional Redis URL. Secure backup and restore with PostgreSQL tools, preserve the operator secret and keep radar outside any publicly exposed Supabase Data API schema. Hosts that run only stateless functions need a separate long-lived scheduler service. The local launcher is intended for loopback clients. A public multi-user web deployment additionally needs TLS, an explicit trusted origin and identity provisioning.
