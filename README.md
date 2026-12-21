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
- Results refresh every 30 seconds. A new installation starts with the directory and collects roles while running. Expand the monitor summary to see coverage and retries.

All 12,473 directory entries have a recurring schedule. Each company becomes eligible for a new check one minute after a normal check. This is a queue, and a full pass through 12,473 companies can take much longer than a minute. The live counter shows successful job checks in the past minute. Continuous polling can use significant bandwidth. A pool of workers handles job feeds separately from website discovery. Slow sites, host rate limits and retries can delay an individual company. Failed checks back off and respect longer retry instructions from job feeds. Missing and unsupported sources stay in the discovery queue.

The monitor supports Greenhouse, Lever, Ashby, SmartRecruiters, Recruitee and Workable. It also samples up to 12 Workday job details per check from supported public sitemaps. It can also read public JobPosting data and direct early-career links on confirmed career pages. A changed page alone does not establish an opening. A directory entry or a successful check cannot guarantee every role is available. Employers may block automated access, require JavaScript or omit deadlines. Always check eligibility and availability on the application page.

A complete feed can confirm removals. Published deadlines expire automatically. Incomplete results cannot confirm closure. During transient failures the last known jobs remain visible with a retry label for up to six hours. The site hides unconfirmed roles until the source confirms them again.

## Local files and checks

The app saves progress in `.radar/state.json` about every 90 seconds during collection and on orderly shutdown. The macOS service logs to `.radar/service.log`. Both are excluded from Git. An unexpected termination may repeat work since the last save.

Run `npm test` for automated tests, including simulated directory scheduling across a restart. Use `npm run dev` for frontend development with the background monitor stopped. You can set PORT for foreground use. No deployment is needed.
