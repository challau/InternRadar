import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { inspectCareerPage } from '../server/structured-careers.js';
import { companyMonitoringStatus } from '../server/company-api.js';
import {
  discoverOfficialSource, enqueueCompanyDiscovery, normalizeCompanyName, readDiscovery,
  runCompanyDiscovery, searchOfficialSite
} from '../server/company-discovery.js';
import { fetchPublicUrl, fetchRobotsAllowed, isPublicAddress, parsePublicUrl, robotsAllows } from '../server/company-network.js';
import { enqueueCompanyDirectory } from '../server/enqueue-directory.js';

const now = '2026-11-28T07:00:00.000Z';
const company = { id: 21, name: 'Nightfall Labs', website: 'http://nightfalllabs.com', country: 'Canada' };
const requestId = '76dc63ac-fc38-4561-9775-325003a52b83';
const json = (value, status = 200) => Response.json(value, { status });
const html = (value, headers = {}) => new Response(value, { headers: { 'content-type': 'text/html', ...headers } });
const db = (handler) => createClient('https://local.supabase.co', 'publishable-key', {
  auth: { autoRefreshToken: false, persistSession: false }, global: { fetch: (url, request) => handler(new URL(url), request) }
});

test('company names normalize consistently and reject a URL instead of a name', () => {
  assert.deepEqual(normalizeCompanyName('Ｎightfall  Labs'), { name: 'Nightfall Labs', key: 'nightfall labs' });
  assert.throws(() => normalizeCompanyName('https://nightfalllabs.com'), { status: 400 });
});

test('company discovery uses the directory website over HTTPS and follows its official careers link', async () => {
  const visited = [];
  const result = await discoverOfficialSource(company.name, company, {
    search: async () => assert.fail('existing website did not need a search request'),
    fetchPage: async (url) => {
      visited.push(url);
      return url.endsWith('/careers')
        ? html('<title>Careers - Nightfall Labs</title><a href="https://jobs.lever.co/nightfalllabs">Open positions</a>')
        : html('<title>Nightfall Labs</title><a href="/careers">Careers</a>');
    }
  });
  assert.equal(result.status, 'verified');
  assert.equal(result.source.provider, 'lever');
  assert.equal(result.source.boardId, 'nightfalllabs');
  assert.deepEqual(visited, ['https://nightfalllabs.com/', 'https://nightfalllabs.com/careers']);
});

test('unaffiliated search links cannot satisfy official-site verification', async () => {
  const checked = [];
  const result = await discoverOfficialSource(company.name, null, {
    search: async () => ['https://linkedin.com/company/nightfall-labs', 'https://careers.invalid/', 'https://jobdirectory.com/nightfall'],
    fetchPage: async (url) => {
      checked.push(url);
      return html('<title>Nightfall Labs</title><script type="application/ld+json">{"@type":"Organization","name":"Nightfall Labs"}</script><a href="https://jobs.lever.co/nightfalllabs">Careers</a>');
    }
  });
  assert.equal(result.status, 'needs_review');
  assert.equal(result.source, undefined);
  assert.deepEqual(checked, ['https://jobdirectory.com/']);
});

test('unknown companies can be discovered from a corroborated official domain', async () => {
  const result = await discoverOfficialSource(company.name, null, {
    search: async () => ['https://nightfalllabs.com/about'],
    fetchPage: async () => html('<title>Nightfall Labs — About</title><a href="https://jobs.ashbyhq.com/nightfall-labs">Jobs</a>')
  });
  assert.equal(result.status, 'verified');
  assert.equal(result.source.provider, 'ashby');
});

test('search provider reports missing configuration gracefully and uses its documented API', async () => {
  assert.equal(await searchOfficialSite('Nightfall Labs', { apiKey: '' }), null);
  const urls = await searchOfficialSite('Nightfall Labs', { apiKey: 'mock-key', fetcher: async (url, request) => {
    assert.equal(url.origin, 'https://api.search.brave.com');
    assert.equal(url.searchParams.get('q'), '"Nightfall Labs" official company careers');
    assert.equal(request.headers['x-subscription-token'], 'mock-key');
    assert.equal(request.redirect, 'error');
    return json({ web: { results: [{ url: 'https://nightfalllabs.com' }] } });
  } });
  assert.deepEqual(urls, ['https://nightfalllabs.com']);
});

test('recognized unsupported providers and website indexing restrictions remain explicit', async () => {
  const unsupported = await discoverOfficialSource(company.name, company, {
    fetchPage: async () => html('<title>Nightfall Labs</title><a href="https://nightfalllabs.wd1.myworkdayjobs.com/en-US/jobs">Careers</a>')
  });
  assert.equal(unsupported.status, 'unsupported');
  assert.equal(unsupported.detected_provider, 'workday');
  const excluded = await discoverOfficialSource(company.name, company, {
    fetchPage: async () => html('<title>Nightfall Labs</title><a href="https://jobs.lever.co/nightfalllabs">Careers</a>', { 'x-robots-tag': 'noindex' })
  });
  assert.equal(excluded.status, 'needs_review');
  assert.equal(excluded.website, undefined);
});

test('destination validation requires publicly routable DNS and HTTPS', async () => {
  assert.equal(parsePublicUrl('https://nightfalllabs.com/careers#list').href, 'https://nightfalllabs.com/careers');
  for (const url of ['https://localhost/careers', 'https://127.0.0.1/careers', 'http://nightfalllabs.com/careers']) {
    assert.throws(() => parsePublicUrl(url), { code: 'INVALID_DESTINATION' });
  }
  assert.equal(isPublicAddress('127.0.0.1'), false);
  assert.equal(isPublicAddress('fd00::1'), false);
  assert.equal(isPublicAddress('::1'), false);
  assert.equal(isPublicAddress('93.184.215.14'), true);
  assert.equal(isPublicAddress('2606:4700::1111'), true);
  await assert.rejects(fetchPublicUrl('https://nightfalllabs.com', {
    lookupHost: async () => [{ address: '10.21.5.3', family: 4 }],
    transport: async () => assert.fail('unapproved destination reached the transport')
  }), { code: 'INVALID_DESTINATION' });
});

test('validated destinations use pinned addresses and restrict redirect hosts', async () => {
  const calls = [];
  const result = fetchPublicUrl('https://public-board.com/jobs', {
    allowedHosts: new Set(['public-board.com']),
    lookupHost: async (hostname) => {
      calls.push(hostname);
      return [{ address: '93.184.215.14', family: 4 }];
    },
    transport: async (url, pin) => {
      calls.push(`${url.hostname} ${pin.address}`);
      return new Response(null, { status: 302, headers: { location: 'https://another-board.com/jobs' } });
    }
  });
  await assert.rejects(result, { code: 'INVALID_DESTINATION' });
  assert.deepEqual(calls, ['public-board.com', 'public-board.com 93.184.215.14']);
});

test('discovery follows robot rules before each website request', async () => {
  assert.deepEqual(robotsAllows(`User-agent: *\nDisallow: /careers\nUser-agent: InternRadarBot\nDisallow: /*private$\nAllow: /careers\nCrawl-delay: 3`, '/careers'), { allowed: true, delayMs: 3000 });
  assert.equal(robotsAllows('User-agent: *\nDisallow: /*private$', '/draft/private').allowed, false);
  const paths = [];
  const result = fetchRobotsAllowed('https://restricted-board.com/jobs', {
    lookupHost: async () => [{ address: '93.184.215.14', family: 4 }],
    minIntervalMs: 0,
    transport: async (url) => {
      paths.push(url.pathname);
      return new Response('User-agent: *\nDisallow: /jobs\n');
    }
  });
  await assert.rejects(result, { code: 'ROBOTS_DISALLOWED' });
  assert.deepEqual(paths, ['/robots.txt']);
});

test('queue deduplicates repeated company requests and returns current status', async () => {
  const saved = { id: requestId, status: 'queued', company_id: company.id, search_name: company.name };
  let posts = 0;
  const client = db((url, request) => {
    const table = url.pathname.split('/').at(-1);
    if (table === 'companies') return json([company]);
    if (request.method === 'POST') {
      assert.equal(url.searchParams.get('on_conflict'), 'lookup_key');
      assert.match(request.headers.get('prefer'), /resolution=ignore-duplicates/);
      assert.equal(JSON.parse(request.body).lookup_key, 'nightfall labs');
      return json(posts++ ? [] : [saved]);
    }
    return json([saved]);
  });
  assert.deepEqual(await enqueueCompanyDiscovery(client, { name: company.name }), saved);
  assert.deepEqual(await enqueueCompanyDiscovery(client, { name: 'nightfall labs' }), saved);
  assert.deepEqual(await readDiscovery(client, requestId), saved);
});

test('leased discovery registers a supported feed with monitoring queued', async () => {
  const task = { id: requestId, company_id: company.id, status: 'queued', attempts: 0, search_name: company.name };
  let finished;
  let registered;
  const client = db((url, request) => {
    const table = url.pathname.split('/').at(-1);
    const body = request.body ? JSON.parse(request.body) : null;
    if (table === 'company_discovery_requests') {
      if (request.method === 'GET') return json(url.searchParams.get('priority') === 'lte.10' ? [] : [task]);
      if (body.status === 'running') {
        assert.equal(url.searchParams.get('attempts'), 'eq.0');
        assert.match(body.lease_token, /^[a-f\d-]+$/);
        return json([{ ...task, ...body }]);
      }
      assert.match(url.searchParams.get('lease_token'), /^eq\./);
      finished = body;
      return new Response(null, { status: 204 });
    }
    if (table === 'companies') {
      if (url.searchParams.has('official_domain')) return json([]);
      if (request.method === 'PATCH') return json({ ...company, ...body });
      return json([company]);
    }
    assert.equal(table, 'company_sources');
    registered = body;
    return json([{ id: 6, ...body }]);
  });
  assert.deepEqual(await runCompanyDiscovery(client, { now, fetchPage: async () => html('<title>Nightfall Labs</title><a href="https://jobs.lever.co/nightfalllabs">Careers</a>') }), [{ status: 'fulfilled', value: 'verified' }]);
  assert.equal(registered.is_verified, false);
  assert.equal(registered.monitoring_enabled, true);
  assert.equal(registered.next_sync_at, now);
  assert.equal(finished.status, 'verified');
  assert.match(finished.message, /queued/);
});

test('an interactive request immediately retries a bulk company without verified coverage', async () => {
  const prior = { id: requestId, company_id: company.id, search_name: company.name,
    status: 'needs_review', priority: 10, updated_at: new Date().toISOString() };
  let update;
  const client = db((url, request) => {
    if (url.pathname.endsWith('/companies')) return json([company]);
    if (request.method === 'POST') return json([]);
    if (request.method === 'PATCH') {
      assert.equal(url.searchParams.get('updated_at'), `eq.${prior.updated_at}`);
      update = JSON.parse(request.body);
      return json([{ ...prior, ...update }]);
    }
    return json([prior]);
  });
  const result = await enqueueCompanyDiscovery(client, { name: company.name });
  assert.equal(update.priority, 100);
  assert.equal(update.status, 'queued');
  assert.equal(result.id, prior.id);
});

test('bulk worker reserves independent capacity for interactive and directory companies', async () => {
  const limits = [];
  const client = db((url) => {
    limits.push([url.searchParams.get('priority'), Number(url.searchParams.get('limit'))]);
    return json([]);
  });
  assert.deepEqual(await runCompanyDiscovery(client, { now, bulkLimit: 2 }), []);
  assert.deepEqual(limits, [['gt.10', 3], ['lte.10', 2]]);
});

test('bulk enrollment walks stable directory batches and sums inserted rows', async () => {
  const requests = [];
  const client = db((url, request) => {
    assert.match(url.pathname, /\/rpc\/enqueue_company_directory$/);
    const { p_after_id, p_batch_size } = JSON.parse(request.body);
    requests.push([p_after_id, p_batch_size]);
    return json(p_after_id === 20 ? { scanned: 1, queued: 0, needs_review: 0, last_company_id: 21, done: true }
      : { scanned: 2, queued: 1, needs_review: 1, last_company_id: 20, done: false });
  });
  assert.deepEqual(await enqueueCompanyDirectory(client, { batchSize: 2 }), { scanned: 3, queued: 1, needs_review: 1, last_company_id: 21 });
  assert.deepEqual(requests, [[0, 2], [20, 2]]);
});

test('company monitoring status reflects verified sources and actual connector state', () => {
  assert.equal(companyMonitoringStatus([]), 'discovered');
  assert.equal(companyMonitoringStatus([{ monitoring_enabled: false }]), 'disabled');
  assert.equal(companyMonitoringStatus([{ monitoring_enabled: true, is_verified: false, connection_status: 'not_tested' }]), 'pending_verification');
  assert.equal(companyMonitoringStatus([{ monitoring_enabled: true, is_verified: true, connection_status: 'failed' }]), 'sync_failed');
  assert.equal(companyMonitoringStatus([{ monitoring_enabled: true, is_verified: true, connection_status: 'connected' }]), 'active_monitoring');
});

const careerHome = 'https://nightfalllabs.com/';
const careersUrl = 'https://careers.nightfalllabs.com/positions';
const oldContent = '<main>Life at Nightfall Labs</main>';
const savedPortal = () => ({
  ...company, careersUrl, status: 'careers_portal', lastCheckedAt: new Date().toISOString(),
  pageHash: inspectCareerPage({ html: oldContent, url: new URL(careersUrl) }, careerHome).pageHash,
});
const checkPortal = (record, fetchPage) => discoverOfficialSource(company.name, record, {
  includeCareerPage: true, fetchPage,
  scorePage(page, site) {
    page.inspection = inspectCareerPage(page, site);
    return page.inspection.records === null ? 0 : page.inspection.records.length + 1;
  },
});

test('unchanged confirmed careers portal uses one request, without claiming a job check', async () => {
  const requests = [];
  const result = await checkPortal(savedPortal(), async url => {
    requests.push(url);
    return html(oldContent);
  });
  assert.deepEqual(requests, [careersUrl]);
  assert.equal(result.status, 'unsupported');
  assert.equal(result.page.inspection.records, null);
});

test('changed content must be rediscovered from the employer and is fetched only once', async () => {
  const requests = [];
  const result = await checkPortal(savedPortal(), async url => {
    requests.push(url);
    return url === careersUrl ? html('<a href="/jobs/1">Marketing Intern</a>') :
      html('<title>Nightfall Labs</title><a href="' + careersUrl + '">Careers</a>');
  });
  assert.deepEqual(requests, [careersUrl, careerHome]);
  assert.equal(result.page.inspection.records[0].title, 'Marketing Intern');
  const unconfirmed = await checkPortal(savedPortal(), async url =>
    url === careersUrl ? html('<a href="/jobs/2">Marketing Intern</a>') : html('<title>Other employer</title>'));
  assert.equal(unconfirmed.status, 'needs_review');
  assert.equal(unconfirmed.page, undefined);
});

test('stale, removed, unrelated and noindex pages cannot shortcut homepage verification', async () => {
  const homepage = htmlText => html('<title>Nightfall Labs</title>' + htmlText);
  for (const override of [{ lastCheckedAt: new Date(Date.now() - 3600000).toISOString() },
    { careersUrl: 'https://unrelated.com/positions' }, { provider: 'lever' }, { pageHash: null }]) {
    const result = await checkPortal({ ...savedPortal(), ...override }, async url => {
      assert.equal(url, careerHome);
      return homepage('<a href="https://jobs.lever.co/nightfall">Careers</a>');
    });
    assert.equal(result.source.provider, 'lever');
  }
  for (const invalid of [new Response(null, { status: 404 }), html(oldContent, { 'x-robots-tag': 'noindex' })]) {
    const requests = [];
    const result = await checkPortal(savedPortal(), async url => {
      requests.push(url);
      return url === careersUrl ? invalid : homepage('<a href="' + careersUrl + '">Careers</a>');
    });
    assert.deepEqual(requests, [careersUrl, careerHome]);
    assert.equal(result.page, undefined);
  }
});

test('a throttled portal propagates retry-after without another attempt', async () => {
  const requests = [];
  await assert.rejects(checkPortal(savedPortal(), async url => {
    requests.push(url);
    return new Response(null, {status: 429, headers: {'retry-after': '3600'}});
  }), { code: 'RATE_LIMITED', retryAfterMs: 3600000 });
  assert.deepEqual(requests, [careersUrl]);
});

test('a verified employer can link to an unfiltered job index behind a second navigation step', async () => {
  const requests = [];
  const result = await checkPortal(company, async url => {
    requests.push(url);
    if (url === careerHome) return html('<title>Nightfall Labs</title><a href="/careers">Careers</a>');
    if (url.endsWith('/careers')) return html('<a href="/search?location=GB">See openings (1)</a><a href="/search">See All Open Roles</a>');
    return html('<a href="https://jobs.lever.co/nightfall">Jobs</a>');
  });
  assert.deepEqual(requests, [careerHome, careerHome + 'careers', careerHome + 'search']);
  assert.equal(result.source.boardId, 'nightfall');
});

test('a missing home link allows a validated careers path and a linked jobs page', async () => {
  const seen = [];
  const result = await checkPortal(company, async url => {
    seen.push(url);
    if (url === careerHome) return html('<title>Nightfall Labs</title>');
    if (url.endsWith('/careers')) return html('<title>Nightfall Labs | Careers</title><a href="/jobs/results">Jobs</a>');
    return html('<a href="/jobs/904">Software Engineering Intern India</a>');
  });
  assert.deepEqual(seen, [careerHome, careerHome + 'careers', careerHome + 'jobs/results']);
  assert.equal(result.page.inspection.records[0].location_text, 'India');
});

test('no guesses before identity checks and no repeated requests for a soft 404', async () => {
  const seen = [];
  const portal = { ...company, website: 'https://nightfalllabs.in/' };
  const invalid = await checkPortal(portal, async url => {
    seen.push(url);
    return html('<title>Unrelated business</title>');
  });
  assert.equal(invalid.status, 'needs_review');
  for (let i = 0; i < 2; i++) {
    const result = await checkPortal(portal, async url => {
      seen.push(url);
      return url.endsWith('/careers') ? html('<title>Careers | Not Found</title><a href="https://jobs.lever.co/unrelated">Jobs</a>') :
        html('<title>Nightfall Labs</title>');
    });
    assert.equal(result.status, 'needs_review');
    assert.equal(result.page, undefined);
  }
  assert.deepEqual(seen, [portal.website, portal.website, portal.website + 'careers', portal.website]);
});

test('first-party serialized navigation can reveal a careers page without fetching scripts or external routes', async () => {
  const seen = [];
  const result = await checkPortal(company, async url => {
    seen.push(url);
    if (url === careerHome) return html(`<title>Nightfall Labs</title><script>
      {"links":[{"href":"https://unrelated.com/jobs"},{"url":"/en-in/careers"}]}
      </script>`);
    return html('<title>Careers - Nightfall Labs</title><a href="https://jobs.lever.co/nightfall">Careers</a>');
  });
  assert.deepEqual(seen, [careerHome, careerHome + 'en-in/careers']);
  assert.equal(result.source.boardId, 'nightfall');
});

test('explicit India index takes precedence without assigning a country to individual roles', async () => {
  const result = await checkPortal(company, async url => {
    if (url === careerHome) return html('<title>Nightfall Labs</title><a href="/careers">Careers</a>');
    if (url.endsWith('/careers')) return html('<a href="/jobs">Jobs</a><a href="/jobs?country=IN">India jobs</a>');
    assert.equal(url, careerHome + 'jobs?country=IN');
    return html('<a href="/jobs/123">Marketing Intern</a>');
  });
  assert.equal(result.page.inspection.records[0].location_text, null);
});

test('unsupported India tenant links remain links only and never trigger cross-domain traffic', async () => {
  const seen = [];
  const result = await checkPortal(company, async url => {
    seen.push(url);
    return html('<title>Nightfall Labs</title><a href="https://other.keka.com/careers">Careers</a>' +
      '<a href="https://nightfalllabs.zohorecruit.in/jobs/Careers">Careers</a>');
  });
  assert.deepEqual(seen, [careerHome]);
  assert.equal(result.status, 'unsupported');
  assert.equal(result.careers_url, 'https://nightfalllabs.zohorecruit.in/jobs/Careers');
  assert.equal(result.page, undefined);
  assert.equal(result.source, undefined);
});
