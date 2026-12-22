import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inspectCareerPage, normalizeStructuredJobs, structuredJobPostings, readStructuredCareers } from '../server/structured-careers.js';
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
    const job = { external_job_id: 'a', title: 'Software Intern', country:'India', application_url: 'https://example.com/jobs/1', application_deadline: '2000-01-01T00:00:00Z' };
    store.reconcileCompanyJobs(company.id, [job]);
    assert.equal(store.queryRoles().total, 0);
    assert.equal(store.queryRoles({ status: 'closed' }).total, 1);
    store.reconcileCompanyJobs(company.id, [{ ...job, external_job_id: 'b', application_deadline: null }]);
    store.reconcileCompanyJobs(company.id, []);
    assert.equal(store.queryRoles({ status: 'closed' }).total, 2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('career cards retain their title across repeated apply links and support employer job IDs', () => {
  const body = `
    <a href="/vacancies/junior-programmer"><h3>Junior Programmer</h3><span>Full time</span></a>
    <a href="/vacancies/junior-programmer">Read More</a>
    <a href="/job-details/?jobid=1234">Graduate Engineer</a>
    <a href="/job-details/?jobid=1234&source=nav">Graduate Engineer</a>
    <a href="/careers/modeling-junior-artist">Modeling Junior Artist</a>
    <a href="/wpr_job_listing/marketing-fresher">Marketing Fresher</a>
    <a href="/jobs/director-operations">Director Operations</a>
    <a href="https://external.com/jobs/123">Software Intern</a>`;
  const { records } = inspectCareerPage({ html: body, url: new URL(page) }, website);
  assert.deepEqual(records.map(r => r.title), ['Junior Programmer', 'Graduate Engineer', 'Modeling Junior Artist', 'Marketing Fresher']);
});

test('confirmed job index with no early-career roles differs from generic careers navigation', () => {
  const inspect = body => inspectCareerPage({html: body, url: new URL(page)}, website).records;
  const senior = '<a href="/jobs/1234">Senior Engineer</a>';
  assert.deepEqual(inspect(senior + '<a href="/jobs/data-scientist">Data Scientist</a>'), []);
  assert.equal(inspect(senior + '<a href="/jobs/1234?ref=footer">Senior Engineer</a>'), null);
  assert.equal(inspect(`
    <a href="/careers/software-engineering">Software Engineering</a>
    <a href="/careers/data-engineering">Data Engineering</a>
    <a href="/careers/programs">Marketing Internships</a>
    <a href="/jobs/categories">Developer Jobs</a>
    <a href="/jobs/?location=Berlin">Junior Designer</a>
    <a href="https://elsewhere.com/jobs/1234">Software Intern</a>
    <a href="/career/teams">Engineer</a>
    <a href="/vacancies/location">Sales Intern</a>`), null);
});

test('recheck the curated careers domain even when it differs from the corporate homepage', async () => {
  const careersUrl = 'https://examplejobs.org/vacancies';
  const company = {website, careersUrl, officialPage:careersUrl};
  const opts = {fetchPage:async (url, options) => {
    assert.equal(url, careersUrl);
    assert.ok(!options.allowedHosts.has('unrelated.org'));
    return new Response(html([posting('Design Intern','/jobs/701',{jobLocation:'Mumbai'})]));
  }};
  const [row] = await readStructuredCareers(company, opts);
  assert.equal(row.location_text, 'Mumbai');
  assert.equal(row.application_url,'https://examplejobs.org/jobs/701');
  assert.equal(await readStructuredCareers({...company,careersUrl:'https://unrelated.org/jobs'},opts),null);
});
