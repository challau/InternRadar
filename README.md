# InternRadar

InternRadar runs on your computer and searches internships and fresher roles from the supplied India company watchlist. Open a company to see its monitoring status, verified openings, and employer application links.

## Run locally

Use Node.js 22.12 or later and Git.

```sh
git clone https://github.com/challau/InternRadar.git
cd InternRadar
npm ci
npm run dev
```

Open the local URL printed in the terminal and leave the terminal open while browsing. The default is [http://127.0.0.1:4317](http://127.0.0.1:4317). If that port is busy, InternRadar selects an available port automatically. The website listens on your computer’s loopback address. It reads live results from a shared backend over the internet and needs no account or API keys. Closing the terminal stops your local website. The shared monitor continues to run.

## Company coverage

The public directory and search use the 487 employers in the imported India company watchlist. Both India-based companies and multinationals with an India presence are included. The backend schedules hourly checks of connected career feeds and retries career-feed discovery for the other companies. Employers without a verified, supported feed remain visible with their coverage status. A failed check may retry later, according to the provider's rate limits.

Jobs must have a current verified posting and a job-specific employer application link. The search uses early-career titles and eligibility signals. Confirm the requirements on the employer's listing before applying.

## Run with your own backend

The local website uses a React frontend and an Express server that reads from the shared Supabase API by default. A Supabase worker checks due boards independently of whether anyone has the website open.

1. Apply the SQL in `supabase/migrations/` in order to a Supabase project. The India watchlist migration loads the supplied names and websites.
2. Copy `.env.example` to `.env` and set the Supabase URL, publishable key, service role key, and admin token for your backend. Keep the service role key and admin token server-side.
3. Register additional official feeds for watchlisted employers. Run `node server/background.js` for ongoing checks from a server you control.
4. For Supabase-hosted monitoring, build the API and worker with `node scripts/build-edge.mjs internradar-api` and `node scripts/build-edge.mjs internradar-worker`. Deploy their bundles as Edge Functions with gateway JWT verification disabled. Each function checks authorization on its protected routes. Apply `supabase/hosted/runtime-tokens.sql`, then substitute your project reference for `PROJECT_REF` in `supabase/hosted/monitor-cron.sql` and apply it.

Set `INTERNRADAR_PUBLIC_API_ORIGIN` when the local Express server should read from a different hosted API. The preconfigured origin serves the published InternRadar data.

The collector supports verified Greenhouse, Lever, Ashby, SmartRecruiters, Recruitee, Workable, and approved custom feeds. Coverage depends on each employer offering an accessible official board. Feed failures keep the previous verified snapshot until it becomes too old to show in search.

## Test and build

```sh
npm test
npm run build
npm start
```

The production build produces frontend assets in `dist/client` and the Sites Worker in `dist/server`.
