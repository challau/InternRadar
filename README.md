# InternRadar

InternRadar checks public employer sources for internships and fresher roles. It runs locally without a login, hosted database or API key. Each installation keeps its own job history.

## Start on any computer

Install Node.js 22.12 or newer with npm and Git. Open a terminal and run

```sh
git clone https://github.com/challau/InternRadar.git
cd InternRadar
npm ci
npm run monitor
```

The monitor builds the local website automatically. Open [InternRadar](http://127.0.0.1:4317). The browser can close while the monitor keeps working. Leave the terminal running and press Ctrl+C to stop. The supervisor restarts the server if it exits. Run one copy per folder. The server listens on 127.0.0.1 only.

## Background monitoring on macOS

After installing dependencies, use `npm run monitor:install` instead of the foreground command. This starts the service now and registers it for your next login. It uses port 4317. Stop and unregister it with `npm run monitor:remove`. Stop it before moving this folder or starting a different server in the same folder.

While the supervisor runs, macOS caffeinate prevents idle sleep. Closing the lid, logging out, shutting down, manually sleeping the Mac or losing internet access can interrupt collection. Continuous monitoring uses bandwidth and battery. A powered, connected computer works best. On restart the scheduler resumes due checks from the last saved state. Open the site or run `npm run status` to check progress.

## Using the directory

The full directory loads in one request. Companies with openings appear first. The browser displays 40 companies at a time to keep scrolling responsive. Scroll down to browse or type in the single search box to search the entire directory immediately.

- Try `internships`, `software intern India`, `freshers`, or a company name. A company name can also find an employer with no confirmed openings.
- Click a company name to see check times and all matching roles. Use **Apply for this role** to open the employer’s listing.
- Results refresh every 30 seconds. A new installation starts with the directory and collects roles while running. Expand the monitor summary to see coverage and retries or [download a company report](http://127.0.0.1:4317/api/coverage.csv).

## What gets checked every minute?

The directory contains 12,473 companies. The one-minute interval is a target. A job check counts only when a public job source returns valid listings, confirms an empty result or confirms that a previously validated feed is unchanged. The monitor tracks companies by ID, so repeated requests to one employer count once. Website discovery, page changes, failed requests and scheduled work do not count as successful job checks.

The summary and `npm run status` show the latest 60 seconds and three separate completed minutes. **In all three** counts the same companies succeeding in each of those minutes. The three-minute history starts fresh on server startup. Last check times survive restarts. The CSV includes the outcome for each employer, check timestamps, scope, retry times and recent minute results.

Workers refill as checks finish and share capacity across providers. Job feeds target one minute between starts and skip missed slots. Discovery revisits unresolved sites and checks known career pages, alternating between those groups. Requests to a shared ATS host are spaced at least 250 milliseconds apart, which limits that host to at most 240 requests a minute. Slow responses, retries, provider limits and website restrictions can delay a full pass considerably. Continuous polling can use significant bandwidth.

The monitor supports Greenhouse, Lever, Ashby, SmartRecruiters, Recruitee and Workable. It samples up to 12 Workday details from supported public sitemaps. For large SmartRecruiters boards it reads the index and requests up to 20 additional job details, prioritizing early-career titles. These samples and job listings extracted from official careers pages are marked as partial. Greenhouse and Ashby can confirm unchanged listings via an HTTP 304 response. A changed page alone does not establish an opening. A directory entry or a successful check cannot guarantee every role is available. Employers may block automated access, require JavaScript or omit deadlines. Always check eligibility and availability on the application page.

A complete feed can confirm removals. Published deadlines expire automatically. Incomplete results cannot confirm closure. During transient failures the last known jobs remain visible with a retry label for up to six hours. The site hides unconfirmed roles until the source confirms them again.

## Local files and checks

The app saves progress in `.radar/state.json` about every 90 seconds during collection and on orderly shutdown. The macOS service logs to `.radar/service.log`. Both are excluded from Git. An unexpected termination may repeat work since the last save.

Run `npm test` for automated tests, including simulated directory scheduling across a restart. Use `npm run dev` for frontend development with the background monitor stopped. You can set PORT for foreground use. No deployment is needed.
