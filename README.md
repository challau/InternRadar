# InternRadar

Simple, dynamic internship and fresher job search across **12,473+ companies** with automatic **every-hour (60-minute)** career feed monitoring.

No external database server, Python setup, or secret API keys are required — clone the repository on any computer and run it locally with Node.js.

## Features

- **All companies loaded (`12,473+`)**: Bundled global directory plus the India company watchlist and verified ATS career boards.
- **Search bar for internships & fresher roles only**: Strictly excludes senior, staff, lead, manager, and 2+/3+ year experienced postings.
- **Every-hour monitoring (`60m` cycle)**: Automatically checks verified Greenhouse, Lever, Ashby, SmartRecruiters, Recruitee, and Workable feeds every hour and discovers career pages across company websites.
- **Dynamic live updates**: Automatically refreshes counts, newly discovered openings, and per-company check statuses without reloading the page.
- **Company-centric view**: Click any company to see its hourly check schedule, run an immediate check, inspect its internships and fresher roles, or connect an ATS career board URL.

## Run Locally on Any Computer

Requires **Node.js 20+** and **npm** (works on macOS, Windows, and Linux).

```sh
git clone https://github.com/challau/InternRadar.git
cd InternRadar
npm install
npm run dev
```

Open the URL printed in your terminal (default: `http://127.0.0.1:4317`, automatically picking an open port if `4317` is in use).

For a production build:

```sh
npm run build
npm start
```

State is stored locally in `.radar/state.json` (gitignored) so hourly check timestamps and discovered boards persist across restarts.

## Optional Environment Variables

Copy `.env.example` to `.env` only if you want to customize the server port or bind host:

- `PORT` (default `4317`)
- `HOST` (default `127.0.0.1`; set `0.0.0.0` to share on your local network)

## Tests

```sh
npm test
```
