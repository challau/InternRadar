import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { normalizeStructuredJobs, structuredJobPostings, readStructuredCareers } from '../server/structured-careers.js';
import { createLocalStore } from '../server/local-store.js';

const html = jobs => '<script type="application/ld+json">' + JSON.stringify({ '@graph': jobs }) + '</script>';
const posting = (title, url, extra = {}) => ({ '@type': 'JobPosting', title, url, ...extra });
const website = 'https://example.com';
const page = website + '/careers';

test('structured postings require official job links and early-career titles', () => {
  const body = html([
    posting('Software Intern', '/jobs/1', { validThrough: '2099-01-01', jobLocation: { address: { addressCountry: 'India' } } }),
    posting('Senior Engineer', '/jobs/2'),
    posting('Graduate Engineer', 'https://evil.example/jobs/3'),
    posting('Intern', '/jobs/4', { validThrough: '2000-01-01' }),
    posting('Intern', '/jobs/1'),
  ]);
  assert.equal(structuredJobPostings(body).length, 5);
  const jobs = normalizeStructuredJobs(body, page, website);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].location_text, 'India');
  assert.equal(jobs[0].application_url, website + '/jobs/1');
});

test('a page without structured postings cannot close existing jobs', async () => {
  const result = await readStructuredCareers({ website, careersUrl: page }, {
    fetchPage: async () => new Response('<html>JavaScript required</html>'),
  });
  assert.equal(result, null);
});

test('deadlines expire and removed postings remain in closed history', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'radar-deadline-'));
  try {
    const store = await createLocalStore({ statePath: path.join(dir, 'state.json') });
    const company = store.companies.find(c => c.name === 'Razorpay');
    const job = { external_job_id: 'a', title: 'Software Intern', application_url: 'https://example.com/jobs/1', application_deadline: '2000-01-01T00:00:00Z' };
    store.reconcileCompanyJobs(company.id, [job]);
    assert.equal(store.queryRoles().total, 0);
    assert.equal(store.queryRoles({ status: 'closed' }).total, 1);
    store.reconcileCompanyJobs(company.id, [{ ...job, external_job_id: 'b', application_deadline: null }]);
    store.reconcileCompanyJobs(company.id, []);
    assert.equal(store.queryRoles({ status: 'closed' }).total, 2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
