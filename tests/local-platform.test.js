import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServerApp } from '../server/index.js';
import { checkCompanyWebsite, syncCompanyBoard } from '../server/local-monitor.js';
import { createLocalStore, POLL_INTERVAL_MINUTES } from '../server/local-store.js';

test('local store loads all bundled companies with 1-minute interval and persists state', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'internradar-store-'));
  const statePath = path.join(temp, 'state.json');
  try {
    const store = await createLocalStore({ statePath });
    assert.ok(store.companies.length >= 12000, `expected 12k+ companies, got ${store.companies.length}`);
    assert.ok(store.companies.every((c) => c.pollIntervalMinutes === POLL_INTERVAL_MINUTES));

    const allCompanies = store.queryCompanies({ limit: 'all' });
    assert.equal(allCompanies.total, store.companies.length);
    assert.equal(allCompanies.items.length, store.companies.length);

    const razorpay = store.companies.find((c) => c.name === 'Razorpay');
    assert.ok(razorpay, 'Razorpay should exist in bundled directory');
    assert.equal(razorpay.provider, 'greenhouse');

    store.reconcileCompanyJobs(
      razorpay.id,
      [
        {
          external_job_id: 'intern-1',
          title: 'Software Engineering Intern',
          description: 'Summer internship in Bengaluru.',
          location_text: 'Bengaluru, India',
          country: 'India',
          job_type: 'internship',
          employment_type: 'internship',
          experience_level: 'student',
          job_category: 'software_engineering',
          work_mode: 'onsite',
          experience_min_years: null,
          experience_max_years: null,
          experience_text: null,
          salary_text: null,
          graduation_year: 2027,
          posted_at: '2026-12-01T00:00:00Z',
          application_deadline: null,
          application_url: 'https://job-boards.greenhouse.io/razorpaysoftwareprivatelimited/jobs/intern-1',
          status: 'active',
        },
        {
          external_job_id: 'senior-1',
          title: 'Senior Staff Engineer',
          description: '8+ years experience required.',
          location_text: 'Bengaluru, India',
          country: 'India',
          job_type: 'full_time',
          employment_type: 'full_time',
          experience_level: 'senior',
          job_category: 'software_engineering',
          work_mode: 'onsite',
          experience_min_years: 8,
          experience_max_years: null,
          experience_text: '8+ years',
          salary_text: null,
          graduation_year: null,
          posted_at: '2026-12-01T00:00:00Z',
          application_deadline: null,
          application_url: 'https://job-boards.greenhouse.io/razorpaysoftwareprivatelimited/jobs/senior-1',
          status: 'active',
        },
      ],
      '2026-12-07T12:00:00.000Z',
    );

    const roles = store.queryRoles({ q: 'sde intern' });
    assert.equal(roles.total, 1);
    assert.equal(roles.items[0].title, 'Software Engineering Intern');
    assert.equal(roles.items[0].roleType, 'internship');

    await store.flush();

    const reloaded = await createLocalStore({ statePath });
    assert.equal(reloaded.queryRoles().total, 1);
    const reloadedRazorpay = reloaded.getCompany(razorpay.id);
    assert.equal(reloadedRazorpay.internshipCount, 1);
    assert.equal(reloadedRazorpay.fresherCount, 0);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test('local monitor syncs ATS boards with gh_jid URLs and discovers boards from websites', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'internradar-mon-'));
  const statePath = path.join(temp, 'state.json');
  try {
    const store = await createLocalStore({ statePath });
    const stripe = store.companies.find((c) => c.name === 'Stripe');
    assert.ok(stripe);

    const syncResult = await syncCompanyBoard(store, stripe, {
      fetcher: async () =>
        new Response(
          JSON.stringify({
            jobs: [
              {
                id: 8138044,
                title: 'Software Engineer, New Grad',
                absolute_url: 'https://stripe.com/jobs/search?gh_jid=8138044',
                location: { name: 'Bengaluru, India' },
                content: 'Early career university graduate role.',
                updated_at: '2026-12-07T10:00:00Z',
              },
              {
                id: 8138045,
                title: 'Account Executive, Enterprise',
                absolute_url: 'https://stripe.com/jobs/search?gh_jid=8138045',
                location: { name: 'Dublin, Ireland' },
                content: 'Requires 6+ years enterprise sales experience.',
                updated_at: '2026-12-07T10:00:00Z',
              },
            ],
          }),
        ),
    });

    assert.equal(syncResult.freshers, 1);
    assert.equal(syncResult.internships, 0);

    const unmapped = store.companies.find((c) => !c.provider && c.website);
    assert.ok(unmapped);
    const discovered = await checkCompanyWebsite(store, unmapped, {
      fetchPage: async (url) =>
        new Response(
          `<title>${unmapped.name}</title><a href="https://jobs.lever.co/example-co">Careers</a>`,
          { headers: { 'content-type': 'text/html' } },
        ),
      fetcher: async () =>
        new Response(
          JSON.stringify([
            {
              id: 'lev-1',
              text: 'Backend Intern',
              hostedUrl: 'https://jobs.lever.co/example-co/lev-1',
              categories: { location: 'Remote, India' },
              descriptionPlain: 'Summer internship.',
            },
          ]),
        ),
    });

    assert.equal(discovered.status, 'verified');
    const refreshed = store.getCompany(unmapped.id);
    assert.equal(refreshed.provider, 'lever');
    assert.equal(refreshed.internshipCount, 1);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test('local HTTP API serves status, companies, early-career roles, and company creation', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'internradar-api-'));
  const statePath = path.join(temp, 'state.json');
  const { app, store } = await createServerApp({
    statePath,
    enableMonitor: false,
    enableFrontend: false,
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.intervalMinutes, 1);
    assert.ok(health.companies >= 12000);

    const allCompanies = await fetch(`${baseUrl}/api/companies?limit=all`).then((r) => r.json());
    assert.equal(allCompanies.total, store.companies.length);

    const coverage = await fetch(baseUrl + '/api/coverage.csv');
    assert.equal(coverage.status, 200);
    assert.match(coverage.headers.get('content-type'), /^text\/csv/);
    assert.match(coverage.headers.get('content-disposition'), /internradar-coverage.csv/);
    const csv = await coverage.text();
    assert.equal(csv.split('\r\n').length, health.companies + 1);
    assert.match(csv, /Job check in past 60s/);
    assert.match(csv, /"'@ LOCUS"/);
    const status = await fetch(baseUrl + '/api/status').then(r => r.json());
    assert.equal(status.checks.successfulLastMinute, 0);
    assert.equal(status.checks.everyMinute, null);

    const toggle = await fetch(`${baseUrl}/api/monitor/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    }).then((r) => r.json());
    assert.equal(toggle.monitoringEnabled, false);

    const razorpay = store.companies.find((c) => c.name === 'Razorpay');
    const detail = await fetch(`${baseUrl}/api/companies/${encodeURIComponent(razorpay.id)}`).then((r) => r.json());
    assert.equal(detail.name, 'Razorpay');
  } finally {
    await store.flush();
    server.close();
    await rm(temp, { recursive: true, force: true });
  }
});
