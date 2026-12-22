import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createLocalStore } from '../server/local-store.js';
import { checkCompanyWebsite, startHourlyMonitor, syncCompanyBoard } from '../server/local-monitor.js';
import { classifyEarlyCareerRole } from '../shared/early-career.js';

async function fixture(t, full = false) {
  const dir = await mkdtemp(path.join(tmpdir(), 'radar-coverage-'));
  const statePath = path.join(dir, 'state.json');
  if (!full) {
    await writeFile(path.join(dir, 'companies.jsonl'), [
      { name: 'Example', website: 'https://example.com', indiaWatchlist: true },
      { name: 'Demo', careerUrl: 'https://jobs.lever.co/demo' },
      { name: 'Data World', website: 'https://boards.greenhouse.io/' },
      { name: 'Missing Site' },
    ].map(row => JSON.stringify(row)).join('\n'));
    await writeFile(path.join(dir, 'seed-boards.json'), '[]');
  }
  const config = { statePath, ...(full ? {} : { dataDir: dir }) };
  const store = await createLocalStore(config);
  t.after(async () => { await store.flush(); await rm(dir, { recursive: true, force: true }); });
  return { store, config };
}

test('two simulated cycles cover every directory ID, including missing websites, across a restart', async t => {
  const { store, config } = await fixture(t, true);
  const ids = new Set(store.companies.map(c => c.id));
  assert.equal(ids.size, 12473);
  const now = Date.now();
  const due = (s, time) => [...s.dueBoardCompanies(time, Infinity), ...s.dueDiscoveryCompanies(time, Infinity)];
  const first = due(store, now);
  assert.equal(first.length, ids.size);
  assert.deepEqual(new Set(first.map(c => c.id)), ids);
  for (const company of first) {
    if (company.provider) store.reconcileCompanyJobs(company.id, [], new Date(now).toISOString());
    else store.recordDiscoveryResult(company.id, { status: 'needs_review' }, new Date(now).toISOString());
  }
  assert.equal(due(store, now + 59999).length, 0);
  await store.flush();
  const restored = await createLocalStore(config);
  const second = due(restored, now + 60000);
  assert.equal(second.length, ids.size);
  assert.deepEqual(new Set(second.map(c => c.id)), ids);
  const { coverage } = restored.getStatus();
  assert.equal(coverage.scheduled, ids.size);
  assert.equal(coverage.current + coverage.unresolved, ids.size);
  assert.ok(coverage.current < ids.size);
});

test('a stalled discovery cannot delay a board, double-book a site, or block shutdown', async t => {
  const { store } = await fixture(t);
  let feeds = 0, pages = 0;
  const monitor = startHourlyMonitor(store, {
    discoveryConcurrency: 1, boardConcurrency: 1, tickMs: 60000,
    fetchPage: async (_, {signal}) => {
      pages++;
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), {once:true}));
    },
    fetcher: async () => { feeds++; return Response.json([]); },
  });
  try {
    await nextTurn();
    store.triggerBoardRefreshAll();
    monitor.runTick(); monitor.runTick();
    await nextTurn();
    assert.equal(feeds, 2);
    assert.equal(pages, 1);
    store.setMonitoringEnabled(false);
    store.triggerBoardRefreshAll();
    monitor.runTick();
    await nextTurn();
    assert.equal(feeds, 2);
  } finally { await monitor.stop(); }
  assert.equal(monitor.status().activeDiscovery, 0);
  assert.equal(store.getStatus().coverage.failed, 0);
});

test('readable page changes are separate from job checks and never create synthetic roles', async t => {
  const { store } = await fixture(t);
  const company = store.companies[0];
  let body = 'Come work with us';
  const fetchPage = async url => new Response(url.endsWith('/careers') ? body :
    '<title>Example</title><a href="/careers">Careers</a>', { headers: { 'Content-Type': 'text/html' } });
  await checkCompanyWebsite(store, company, {fetchPage});
  assert.equal(store.getStatus().coverage.pageOnly, 1);
  assert.equal(store.getStatus().verifiedCount, 0);
  body = '<a href="/jobs/123">Engineering Intern India</a><a href="/jobs/12">Senior Engineer</a><a href="https://unrelated.com/jobs/1">Marketing Intern</a>';
  await checkCompanyWebsite(store, company, {fetchPage});
  assert.ok(company.pageChangedAt);
  assert.equal(store.queryRoles().total, 1);
  assert.equal(store.queryRoles().items[0].applyUrl, 'https://example.com/jobs/123');
  assert.equal(store.getStatus().verifiedCount, 1);
  body = '<p>Positions are loaded dynamically.</p>';
  await checkCompanyWebsite(store, company, {fetchPage});
  assert.equal(store.queryRoles().total, 0);
  assert.equal(store.queryRoles({status:'closed'}).total, 0);
  assert.equal(store.getStatus().coverage.pageOnly, 1);
});

test('failed feed retries preserve jobs without reporting a successful check', async t => {
  const { store } = await fixture(t);
  const c = store.companies[1];
  const now = new Date().toISOString();
  store.reconcileCompanyJobs(c.id, [{external_job_id:'a',title:'Data Intern',location_text:'Bengaluru'},
    {external_job_id:'b',title:'Graduate Engineer',location_text:'Indianapolis, Indiana'}], now);
  await syncCompanyBoard(store, c, { now, fetcher: async () => new Response(null, {status:429,headers:{'retry-after':'7200'}}) });
  assert.equal(store.getStatus().coverage.failed, 1);
  assert.equal(store.getStatus().verifiedCount, 0);
  assert.equal(store.queryRoles().total, 1);
  assert.equal(store.queryRoles({country:'India',group:'company'}).roleTotal, 1);
  assert.equal(store.dueBoardCompanies(Date.parse(now)+7199999).length, 0);
});

test('experienced positions are excluded even if the job title suggests an internship or junior position', () => {
  assert.equal(classifyEarlyCareerRole({title:'Junior Developer',experience_min_years:2,experience_max_years:4}), null);
  assert.equal(classifyEarlyCareerRole({title:'Software Engineer Intern',description:'Requires 3+ years of experience'}), null);
  assert.equal(classifyEarlyCareerRole({title:'New Grad Analyst',description:'2–4 years of experience'}), null);
  assert.equal(classifyEarlyCareerRole({title:'Graduate Engineer',description:'0–2 years of experience'}), 'fresher');
});

test('a verified careers redirect can supply a new board, and the replacement survives restart', async t => {
  const { store, config } = await fixture(t);
  const company = store.companies[1];
  company.website = 'https://demo.com/';
  const fetchPage = async (url, options) => {
    if (url.endsWith('/careers')) {
      options.onExternalRedirect(new URL('https://jobs.lever.co/demonew'));
      throw Object.assign(new Error('External redirect'), { code: 'INVALID_DESTINATION' });
    }
    return new Response('<title>Demo</title><a href="/careers">Careers</a>', { headers: { 'Content-Type': 'text/html' } });
  };
  await checkCompanyWebsite(store, company, { fetchPage, deferFeed: true });
  assert.equal(company.boardId, 'demonew');
  assert.equal(company.status, 'pending_sync');
  assert.equal(store.getStatus().verifiedCount, 0);
  await store.flush();
  assert.equal((await createLocalStore(config)).getCompanyRecord(company.id).boardId, 'demonew');
});

test('one-year minimum and old failed checks cannot inflate the open fresher count', async t => {
  const {store} = await fixture(t);
  const company = store.companies[1];
  store.reconcileCompanyJobs(company.id, [
    { external_job_id: 'junior', title: 'Junior Engineer', experience_min_years: 1, experience_max_years: 3 },
    { external_job_id: 'grad', title: 'New Grad Engineer', country:'IN' },
  ]);
  assert.equal(store.queryRoles().total, 1);
  store.recordCompanyCheckFailure(company.id, 'Temporary failure');
  store.expireDeadlines(Date.now() + 7 * 3600000);
  assert.equal(store.queryRoles().total, 0);
  assert.equal(store.queryRoles({status:'closed'}).total, 0);
});

test('cancellation before DNS never starts an orphan lookup, and a later DNS rejection is handled', async () => {
  const {fetchPublicUrl} = await import('../server/company-network.js');
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(fetchPublicUrl('https://example.com/', {
    signal: controller.signal,
    beforeRequest: async () => { controller.abort(); },
    lookupHost: async () => { calls++; throw new Error('ENOTFOUND'); },
  }), {name:'AbortError'});
  assert.equal(calls, 0);
  const second = new AbortController();
  let fail;
  const pending = fetchPublicUrl('https://example.com/', {
    signal: second.signal,
    lookupHost: () => new Promise((_, reject) => { fail = reject; }),
  });
  second.abort();
  await assert.rejects(pending, {name:'AbortError'});
  fail(new Error('ENOTFOUND'));
  await nextTurn();
});

test('website transfers enforce the limit before and after gzip decompression', async () => {
  const {decodePage} = await import('../server/company-network.js');
  const {gzipSync} = await import('node:zlib');
  const page = Buffer.from('Welcome '.repeat(500));
  const compressed = gzipSync(page);
  assert.deepEqual(await decodePage(compressed, 'gzip', page.length), page);
  await assert.rejects(decodePage(compressed, 'gzip', 200), {code:'UNUSABLE_RESPONSE'});
  await assert.rejects(decodePage(page, 'identity', 200), {code:'UNUSABLE_RESPONSE'});
});

test('unresolvable bare domain can recover through the matching www homepage on retry', async t => {
  const {store} = await fixture(t);
  const c = store.companies[0];
  store.recordCompanyCheckFailure(c.id, 'getaddrinfo ENOTFOUND example.com');
  const urls = [];
  await checkCompanyWebsite(store, c, { fetchPage: async url => {
    urls.push(url);
    return new Response('<title>Example</title><a href="/karriere">Karriere</a>', {headers:{'content-type':'text/html'}});
  } });
  assert.equal(c.website,'https://www.example.com/');
  assert.deepEqual(urls,['https://www.example.com/','https://www.example.com/karriere']);
  assert.equal(c.status,'careers_portal');
});

test('full directory includes empty employers and compact active early-career roles only', async t => {
  const { store } = await fixture(t);
  const c = store.companies[1];
  store.reconcileCompanyJobs(c.id, [
    {external_job_id:'a',title:'Data Intern',country:'India',description:'Long description'},
    {external_job_id:'b',title:'Graduate Engineer',location_text:'Chandigarh'},
    {external_job_id:'c',title:'Senior Engineer'},
  ], new Date().toISOString());
  const list = () => store.queryCompanies({limit:'all',includeRoles:'yes'}).items;
  const rows = list();
  assert.equal(rows.length, store.companies.length);
  assert.deepEqual(rows[0].roles.map(job => job.roleType).sort(), ['fresher','internship']);
  assert.ok(rows.slice(1).every(row => row.roles.length === 0));
  assert.ok(!('description' in rows[0].roles[0]));
  store.reconcileCompanyJobs(c.id, [], new Date().toISOString());
  assert.ok(list().every(row => row.roles.length === 0));
});

test('the same companies must succeed in all three distinct minutes to count as repeat coverage', async () => {
  const { createCheckHistory } = await import('../server/check-history.js');
  const history = createCheckHistory(0);
  for (const time of [0, 9000, 59999, 60000, 120000, 180000]) history.record('always', time, true);
  history.record('once', 42000, true);
  history.record('other', 70000, true);
  history.record('other', 140000, true);
  history.record('attempt only', 1000, false);
  history.record('attempt only', 62000, false);
  history.record('attempt only', 121000, false);
  assert.equal(history.summary(179999).everyMinute, null);
  const summary = history.summary(180000);
  assert.equal(summary.distinct, 3);
  assert.equal(summary.everyMinute, 1);
  assert.deepEqual(summary.minutes.map(m => [m.attempted, m.successful]), [[3,2], [3,2], [3,2]]);
  assert.deepEqual(history.verifiedIn('other', 180000), [false, true, true]);
  assert.equal(history.summary(240000).everyMinute, 1);
  assert.equal(history.summary(300000).everyMinute, 0);
  assert.equal(history.summary(600000).distinct, 0);
});

test('successful checks use start cadence while failure cooldowns survive forced refresh and restart', async t => {
  const {store, config} = await fixture(t);
  const board = store.companies[1];
  const start = Date.now() - 10000;
  const finished = new Date(start + 10000).toISOString();
  store.reconcileCompanyJobs(board.id, [], finished, { complete: false, startedAt: start });
  assert.equal(Date.parse(board.nextCheckAt), start + 60000);
  assert.equal(store.getStatus().checks.partialLastMinute, 1);
  store.reconcileCompanyJobs(board.id, [], finished, { startedAt: start - 60000 });
  assert.equal(Date.parse(board.nextCheckAt), start + 60000);
  assert.equal(store.getStatus().checks.partialLastMinute, 0);
  store.recordCompanyCheckFailure(board.id, 'HTTP 429', 7200000, finished);
  assert.equal(store.triggerBoardRefreshAll(), 0);
  await store.flush();
  const saved = await createLocalStore(config);
  assert.equal(saved.dueBoardCompanies(start + 7200000).length, 0);
  assert.equal(saved.dueBoardCompanies(start + 7210000).length, 1);
  assert.equal(saved.getStatus().checks.everyMinute, null);
});

test('one provider cannot consume every feed slot and completions refill before the next tick', async t => {
  const { store } = await fixture(t);
  for (let i = 0; i < 7; i++) {
    store.addOrConnectCompany({name: 'GH ' + i, careerUrl: 'https://job-boards.greenhouse.io/demo' + i});
  }
  store.addOrConnectCompany({name:'Ashby example', careerUrl:'https://jobs.ashbyhq.com/example'});
  const pending = [];
  const monitor = startHourlyMonitor(store, {
    discoveryBatchSize: 0, boardConcurrency: 7, tickMs: 60000,
    fetcher: (url, {signal}) => new Promise((resolve, reject) => {
      pending.push({url,resolve});
      signal.addEventListener('abort', () => reject(signal.reason), { once:true });
    }),
  });
  try {
    await nextTurn();
    assert.equal(pending.length, 7);
    assert.equal(monitor.status().activeByProvider.greenhouse, 5);
    assert.equal(monitor.status().activeByProvider.ashby, 1);
    pending.find(row => row.url.includes('greenhouse')).resolve(Response.json({jobs:[]}));
    await nextTurn();
    assert.equal(pending.length, 8);
    assert.equal(new Set(pending.map(row => row.url)).size, 8);
    assert.equal(monitor.status().activeFeeds, 7);
  } finally {
    await monitor.stop();
  }
  assert.equal(monitor.status().activeFeeds, 0);
  assert.equal(store.getStatus().coverage.failed, 0);
});

test('a verified alternative website persists and page-only records stay separate from successful checks', async t => {
  const {store, config} = await fixture(t);
  const c = store.companies[0];
  store.recordDiscoveryResult(c.id, {
    website: 'https://example.io', recoveredWebsite: true, status:'unsupported',
    careers_url:'https://example.io/jobs', pageHash:'abcdef',
  });
  const report = store.coverageReport();
  assert.equal(report.rows.length, store.companies.length);
  assert.equal(store.getStatus().checks.attemptedLastMinute, 1);
  assert.equal(store.getStatus().checks.successfulLastMinute, 0);
  const [lead,page] = store.dueDiscoveryCompanies(Date.now()+60000, 2);
  assert.equal(page.id,c.id);
  assert.ok(!lead.pageHash);
  await store.flush();
  const saved = await createLocalStore(config);
  assert.equal(saved.getCompanyRecord(c.id).website, 'https://example.io/');
});

test('India directory includes every employer and reports partial checks separately', async t => {
  const { store } = await fixture(t, true);
  const [one, two] = store.companies;
  store.reconcileCompanyJobs(one.id, [], new Date().toISOString(), {complete:false});
  store.reconcileCompanyJobs(two.id, []);
  const {checks} = store.getStatus();
  assert.equal(checks.successfulLastHour, 2);
  assert.equal(checks.partialLastHour, 1);
  const directory = store.queryCompanies({filter:'india', limit:'all'}).items;
  assert.equal(directory.length, 12473);
  assert.ok(directory.every(c=>c.monitoringEnabled && c.nextCheckAt));
  assert.equal(store.queryCompanies({filter:'with_openings'}).total, 0);
});
