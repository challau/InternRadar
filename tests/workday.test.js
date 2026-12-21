import test from 'node:test';
import assert from 'node:assert/strict';
import { identifyWorkdayBoard, readWorkday } from '../server/workday.js';

const origin = 'https://acme.wd5.myworkdayjobs.com';
const careersUrl = origin + '/External';
const boardId = 'acme.wd5.myworkdayjobs.com/External';
const company = { careersUrl, boardId, provider: 'workday' };
const internship = careersUrl + '/job/India-Bengaluru/Engineering-Intern_JR123-1';
const graduate = careersUrl + '/job/Seattle/Graduate-Software-Engineer_JR456';
const senior = careersUrl + '/job/Paris/Senior-Software-Engineer_JR789';

const index = urls => '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
  urls.map(url => '<url><loc>' + url + '</loc></url>').join('') + '</urlset>';
const detail = (fields = {}) => '<script type="application/ld+json">' + JSON.stringify({
  '@type': 'JobPosting', title: 'Software Engineering Intern', identifier: { value: 'JR123' },
  jobLocation: { address: { addressLocality: 'Bengaluru', addressCountry: 'India' } },
  ...fields
}) + '</script>';
const fetchStub = (urls, getDetail) => async url =>
  url === careersUrl + '/siteMap.xml' ? new Response(index(urls)) : getDetail(url);

test('Workday board identity includes tenant and site, without locale or job filters', () => {
  for (const value of [careersUrl, careersUrl + '?q=intern', internship, origin + '/en-US/External/jobs']) {
    assert.deepEqual(identifyWorkdayBoard(value), { provider: 'workday', boardId, careerUrl: careersUrl });
  }
  for (const value of [origin, origin + '/wday/cxs', origin + '/en-US/Internal',
    origin + '/External%2fOther', careersUrl.replace('https:', 'http:'), origin + '.evil.com/External',
    'https://example.com/External', 'https://name:password@acme.wd5.myworkdayjobs.com/External']) {
    assert.equal(identifyWorkdayBoard(value), null);
  }
});

test('Workday samples early-career postings and checks same-site job details before publishing', async () => {
  const requests = [];
  const records = await readWorkday(company, { fetchPage: async (url, options) => {
    requests.push(url);
    assert.deepEqual([...options.allowedHosts], ['acme.wd5.myworkdayjobs.com']);
    assert.ok(options.signal instanceof AbortSignal);
    if (url === careersUrl + '/siteMap.xml') return new Response(index([
      senior, internship, graduate, internship, graduate.replace('External', 'Other'),
      graduate.replace('acme.', 'other.'), 'https://unrelated.com/jobs/1'
    ]));
    if (url === graduate) return new Response(detail({ title: 'Graduate Software Engineer', identifier: null, url }));
    return new Response(detail());
  } });
  assert.deepEqual(requests, [careersUrl + '/siteMap.xml', internship, graduate]);
  assert.deepEqual(records.map(r => [r.application_url, r.job_type]),
    [[internship, 'internship'], [graduate, 'fresher']]);
  assert.equal(records[0].location_text, 'Bengaluru, India');
  assert.equal(records[0].title, 'Software Engineering Intern');
});

test('Workday cannot use mismatched, empty, disallowed or unverified job sources', async () => {
  await assert.rejects(readWorkday({ ...company, boardId: 'Other' }, { fetchPage: assert.fail }), /do not match/);
  for (const body of [index([]), index([internship.replace('External', 'Other')]), '<!DOCTYPE urlset>' + index([internship]), '<html/>']) {
    await assert.rejects(readWorkday(company, { fetchPage: async () => new Response(body) }), /Workday/);
  }
  for (const body of ['<p>Job unavailable</p>', detail({ identifier: 'JR321' }), detail({ url: graduate }),
    detail({ url: 'https://unrelated.com/jobs/123' }), detail({ identifier: null }), '<meta name="robots" content="noindex">' + detail()]) {
    await assert.rejects(readWorkday(company, { fetchPage: fetchStub([internship], () => new Response(body)) }), /Workday/);
  }
});

test('Workday requires verified JSON-LD even for a no-match check and filters expired and senior jobs', async () => {
  for (const [url, fields] of [[senior, { title: 'Senior Engineer', identifier: 'JR789' }],
    [internship, { validThrough: '2020-01-01' }], [internship, { title: 'Senior Software Engineering Intern' }]]) {
    const records = await readWorkday(company, { fetchPage: fetchStub([url], () => new Response(detail(fields))) });
    assert.deepEqual(records, []);
  }
  await assert.rejects(readWorkday(company, { fetchPage: fetchStub([senior], () => new Response('')) }), /verified/);
});

test('Workday aborts early, respects throttling and limits the detail sample', async () => {
  await assert.rejects(readWorkday(company, { signal: AbortSignal.abort(), fetchPage: assert.fail }), { name: 'AbortError' });
  const throttled = () => new Response(null, { status: 429, headers: { 'retry-after': '95' } });
  await assert.rejects(readWorkday(company, { fetchPage: fetchStub([internship, graduate], throttled) }), { retryAfterMs: 95000 });
  const urls = Array.from({ length: 23 }, (_, i) => internship.replace('JR123-1', 'JR' + i));
  const fetchPage = fetchStub(urls, url => new Response(detail({ identifier: url.split('_').at(-1) })));
  const first = await readWorkday(company, { fetchPage, now: '2026-01-01T00:00:00Z' });
  const next = await readWorkday(company, { fetchPage, now: '2026-01-01T01:00:00Z' });
  assert.equal(first.length, 12);
  assert.equal(new Set([...first, ...next].map(r => r.application_url)).size, 23);
});

test('local monitor treats Workday results as partial snapshots', async () => {
  const { syncCompanyBoard } = await import('../server/local-monitor.js');
  const store = {
    reconcileCompanyJobs(id, records, now, options) {
      assert.equal(id, 'acme');
      assert.equal(records.length, 1);
      assert.equal(options.complete, false);
      return 'saved';
    }
  };
  assert.equal(await syncCompanyBoard(store, { ...company, id: 'acme' }, {
    fetchPage: fetchStub([internship], () => new Response(detail()))
  }), 'saved');
});
