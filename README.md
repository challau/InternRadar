# InternRadar

InternRadar is a local, dark-mode workspace for finding internships and fresher roles and monitoring employer career boards worldwide. Search the company directory, track an employer, and open a job's original application page. The overview and scan history read from your own PostgreSQL database.

## Run on your computer

Use Node.js 22.12+, npm, Python 3.11+ with venv, and PostgreSQL 15+ server tools on macOS, Linux or Windows with WSL. The launcher needs both initdb and pg_ctl on PATH, or a PostgreSQL connection supplied through DATABASE_URL. On macOS with Homebrew, install the prerequisites with:

```sh
brew install node python postgresql@18
export PATH="$(brew --prefix postgresql@18)/bin:$PATH"
```

```sh
git clone https://github.com/challau/InternRadar.git
cd InternRadar
npm ci
npm run dev
```

For an existing clone, run `git pull --ff-only`, `npm ci` and `npm run dev` in its directory. Open the loopback URL printed in Terminal. InternRadar tries port 4317 and selects another available port if necessary. Initial setup creates a Python virtual environment, initializes a private PostgreSQL cluster, imports the directory and starts fetching the connected boards. Job counts start at zero until a successful scan.

Keep the launcher running for scheduled checks. You can close the browser. Ctrl+C stops the website, API and worker. Your data stays in `.radar/postgres`. The local database uses a private Unix socket. To stop that database after exiting the launcher, use `pg_ctl -D .radar/postgres stop`. Additional copies can use separate databases.

## Coverage and controls

The imported directory snapshot has 12,473 companies from the existing project, including all 487 supplied India companies. It includes 42 previously identified boards. Source coverage, website and country fields vary by company. Directory membership does not establish a currently accessible feed. Each local installation independently tests its connected boards.

- **Companies** searches names and countries. Add an employer by name and HTTPS website. On its details page, use **Find career board** to check its official website or **Connect board** to specify a known supported URL.
- **Track company** subscribes your profile to future new openings. **Start monitoring** enables the shared schedule for that board. These actions are independent.
- **Jobs** filters early-career openings by title, employer, location, country, job type, work mode, experience, status and posted date. Job details show the application URL and latest observation.
- **Monitoring** shows actual per-company schedules and outcomes. Start, stop, change the interval, scan now or retry a failed scan. Scan history includes errors and new, changed and closed counts.
- **Settings** controls your in-app notifications and lets you switch between configured profiles.

The default interval is 15 minutes. SmartRecruiters has a 60-minute minimum. Ingested boards include Greenhouse, Lever, Ashby, SmartRecruiters, Workable and Recruitee. Unsupported career pages remain visible for review. Failed requests do not close jobs.

## Operating the workspace

`npm run build && npm start` runs the production Next.js build with the same API and scheduler. `npm run worker` runs the scheduler alone, for instance under a service manager. Use a single launcher for a local installation. For a continuous deployment, keep the worker and database running on an always-on machine. Export environment variables in the shell before launching.

| Variable | Purpose |
| --- | --- |
| DATABASE_URL | Optional PostgreSQL connection with permission to create and use the private radar schema. A Supabase PostgreSQL connection is supported. |
| REDIS_URL | Optional Redis service for shared provider rate-limit cooldowns. PostgreSQL stores the durable queue and retry floors. |
| PORT | Require a particular local web port. Leave unset for automatic selection. |
| RADAR_ADMIN_TOKEN | Optional operator secret of at least 32 characters. The launcher otherwise generates a private local key in .radar/operator.key. |
| RADAR_USER_KEYS | Optional JSON object mapping distinct profile names to unique secrets of at least 32 characters. Owner is reserved. |
| RADAR_PROFILE_REQUIRED | Set to 1 to require an explicit profile token in Settings. Adding member keys also enables this mode. |
| RADAR_CORS_ORIGINS | Optional comma-separated allowed browser origins when integrating directly with the API. |

The default trusts the current machine's loopback interface and opens in the owner profile. Keep the local interface bound to loopback. Users on a shared workstation can enable profile-required mode and use separate browser profiles. The owner can change scans and companies. Members can search, track companies, read their own notifications and edit their own settings. Keep tokens server-side or enter them through the local Settings form.

The legacy React/Express version remains available with `npm run legacy`. Its shared Supabase India watchlist and hourly scheduler operate separately. The rebuild imports company metadata and starts its own scan history. It does not migrate private user accounts, previous jobs or notification records from that service.

## Tests

```sh
npm test
python3 scripts/workspace.py prepare
.venv/bin/python -m pip install -r backend/requirements-test.txt
npm run test:api
npm run build
npx playwright install chromium
npm run test:browser
```

Browser tests use installed Google Chrome on macOS when available. Set CHROME_PATH for another installation. The end-to-end suite starts an isolated production workspace, tracks CRED, scans its real Lever feed and verifies the resulting job and notification. It requires internet access and a current qualifying opening. API regression tests exercise missing-job and retry behavior using controlled snapshots in disposable PostgreSQL databases. Set RADAR_TEST_ADMIN_DSN to test against a dedicated PostgreSQL server with database creation permissions.

[Project audit](docs/PROJECT_AUDIT.md) · [Architecture](docs/ARCHITECTURE.md) · [API](docs/API_DOCUMENTATION.md) · [Database](docs/DATABASE_SCHEMA.md) · [Monitoring](docs/MONITORING_FLOW.md)
