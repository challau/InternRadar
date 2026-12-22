# InternRadar

InternRadar checks public employer sources for **internships and fresher roles across India**. It runs locally without a login, hosted database or API key. Each installation keeps its own job history.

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

All 12,473 companies appear in one numbered vertical list. Companies with openings appear first. Choose **Company A–Z** to jump to a letter. The browser skips painting off-screen groups until you scroll to them. Clear the search box to return to the entire directory.

- Try `internships`, `software intern Pune`, `freshers`, `Bengaluru`, or a company name. A company name can also find an employer with no confirmed openings.
- Search results automatically expand matching roles. Click any company name to see its check times and available website and careers links. Use **Apply for this role** to open the employer’s listing.
- Results refresh every 30 seconds. A new installation starts with the directory and collects roles while running. Expand the monitor summary to see coverage and retries or [download a company report](http://127.0.0.1:4317/api/coverage.csv).

## India coverage

All 12,473 employers stay in the directory, including companies headquartered abroad. Each vacancy needs evidence of an Indian location. The filter accepts Indian country codes, all 28 states and 8 union territories, and recognized city, district and town names. Search understands alternative names such as Gurgaon and Gurugram. A multi-office listing can qualify through any of its Indian locations.

Remote roles need explicit eligibility in India. A generic “Remote” or “APAC” label is insufficient. Some employers omit locations, use ambiguous place names or hide eligibility in application forms. These limits can cause missed matches or incorrect results.

SmartRecruiters receives a country filter for India. For sources with a global feed, the local monitor checks the feed and keeps only India matches. Workday prioritizes Indian locations in its sample. Upgrading an existing installation filters previously saved roles and starts a fresh count of successful India checks.

## What gets checked every minute?

The directory contains 12,473 companies. The one-minute interval is a target. A job check counts only when a public job source returns valid listings, confirms an empty result or confirms that a previously validated feed is unchanged. The monitor tracks companies by ID, so repeated requests to one employer count once. Website discovery, page changes, failed requests and scheduled work do not count as successful job checks.

The summary and `npm run status` show how many distinct companies returned a successful India job check in the past hour, including how many had only a partial result on their last successful check. They also show the latest 60 seconds and three separate completed minutes. **In all three** counts the same companies succeeding in each of those minutes. The three-minute history starts fresh on server startup. Last check times survive restarts. The CSV includes the outcome for each employer, check timestamps, scope, retry times and recent minute results.

Workers refill as checks finish and share capacity across providers. Job feeds target one minute between starts and skip missed slots. Discovery revisits unresolved sites and checks known career pages, alternating between those groups. Requests to a shared ATS host are spaced at least 250 milliseconds apart, which limits that host to at most 240 requests a minute. Slow responses, retries, provider limits and website restrictions can delay a full pass considerably. Continuous polling can use significant bandwidth.

The monitor supports Greenhouse, Lever, Ashby, SmartRecruiters, Recruitee and Workable. Greenhouse and Ashby can confirm unchanged listings via an HTTP 304 response. It samples up to 12 Workday details from supported public sitemaps. For SmartRecruiters it reads the live India index and requests up to 20 additional job details per check, prioritizing internships and entry-level listings. It reuses matching details for up to 45 minutes when the posting ID, advert version, release date and listing metadata still match. A missing detail keeps the check partial. Workday requests share a cooldown when the service returns a rate limit.

The monitor marks samples, listings extracted from employer pages and public indexes from BambooHR, Breezy, JazzHR, Jobvite, Personio, Teamtailor and Trakstar as partial. A directory entry or a successful check cannot guarantee every role is available. Employers may block automated access, require JavaScript or omit deadlines. Always check eligibility and availability on the application page.

A complete feed can confirm removals. Published deadlines expire automatically. Incomplete results cannot confirm closure. During transient failures the last known jobs remain visible with a retry label for up to six hours. The site hides unconfirmed roles until the source confirms them again.

## Directory sources

- `data/seed-boards.json` includes public employer board URLs. The India additions were checked against employer listings on [SmartRecruiters](https://www.smartrecruiters.com/) and [Breezy](https://solvative.breezy.hr/). No job history is bundled.
- `data/official-careers.json` includes 203 employers with career links and references. The CSV includes these references even if automated checks fail.
- `data/career-leads.json` contains 2,867 possible sources matched by employer name from the [OpenJobs company directory](https://github.com/outscal/OpenJobs/tree/cdcc533521afb61f4e60657b3dbe06e484ccddcf). The monitor checks the destination and employer identity before using a candidate. It can check an alternate board even when the directory already lists a careers landing page. A confirmed public board is queued for a separate listings check. Importing a link never counts as a job check.
- `data/india-locations.json` contains 9,789 place names grouped and deduplicated within each state or territory. These come from the states, districts, subdistricts and urban local bodies in [Indian Cities Data](https://github.com/kalyangupta12/indian-cities-data/tree/ce94ea75b7afdadac76de78dce4286ed11bdf82f). Both data licenses are in [data/licenses](data/licenses).

The data files are included. To rebuild them from local copies of the linked revisions, run these commands in the InternRadar directory.

```sh
node scripts/import-career-leads.mjs /path/to/OpenJobs/data/companies_v2.json
node scripts/import-india-locations.mjs /path/to/indian-cities-data/data/generated
```

## Local files and checks

The app saves progress in `.radar/state.json` about every 90 seconds during collection and on orderly shutdown. The macOS service logs to `.radar/service.log`. Both are excluded from Git. An unexpected termination may repeat work since the last save.

Run `npm test` for automated tests, including simulated directory scheduling across a restart. Use `npm run dev` for frontend development with the background monitor stopped. You can set PORT for foreground use. No deployment is needed.
