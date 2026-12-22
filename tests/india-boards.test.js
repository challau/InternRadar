import test from 'node:test';
import assert from 'node:assert/strict';
import { identifyCareerBoard } from '../server/ats-connectors.js';
import { verifyBoardLead } from '../server/career-leads.js';
import { checkCompanyWebsite } from '../server/local-monitor.js';

const company = {
  name:'Example Labs', website:'https://examplelabs.com/',
  officialPage:'https://examplelabs.com/careers',
  boardLead:'https://careers.smartrecruiters.com/ExampleLabs',
};
const board = identifyCareerBoard(company.boardLead);
const index = (name, identifier='ExampleLabs', country='in') => Response.json({
  content:[{id:'1', company:{name,identifier}, location:{country}}],
});

test('a verified public India index can supplement an official careers landing page', async () => {
  let result;
  const store = {recordDiscoveryResult(_id, data) {result = data;}};
  await checkCompanyWebsite(store, {...company}, {
    fetchPage:async () => assert.fail('verified index should be used'),
    fetcher:async url => {
      assert.equal(new URL(url).searchParams.get('country'),'in');
      return index('Example Labs');
    },
  });
  assert.deepEqual(result.source,board);
});

test('a directory suggestion cannot substitute a different employer, tenant or non-India result', async () => {
  const fetchPage = async () => new Response('<title>Unknown</title>',{headers:{'content-type':'text/html'}});
  for (const fetcher of [async()=>index('Example Labs Plus'), async()=>index('Example Labs','Other'),
    async()=>index('Example Labs','ExampleLabs','us'),async()=>Response.json({content:[]})]) {
    assert.equal(await verifyBoardLead(company, board, {fetcher,fetchPage}),null);
  }
});

test('unconfirmed alternative never suppresses an official site or its job links', async () => {
  let result;
  const store = {recordDiscoveryResult(_id, data) {result = data;}};
  await checkCompanyWebsite(store, {...company}, {
    fetcher:async () => index('Someone Else'),
    fetchPage:async () => new Response('<a href="https://jobs.lever.co/ExampleLabs">Jobs</a>',
      {headers:{'content-type':'text/html'}}),
  });
  assert.equal(result.source.provider,'lever');
});

test('a Workday robots rate limit pauses other tenants but not unrelated sites', async () => {
  const { fetchRobotsAllowed, workdayReady } = await import('../server/company-network.js');
  const requested = [];
  const options = {
    lookupHost:async () => [{address:'93.184.215.14', family:4}], minIntervalMs:0,
    transport:async url => {
      requested.push(url.hostname + url.pathname);
      return url.hostname.endsWith('.myworkdayjobs.com')
        ? new Response(null,{status:429,headers:{'retry-after':'150'}}) : new Response('OK');
    },
  };
  await assert.rejects(fetchRobotsAllowed('https://first.wd5.myworkdayjobs.com/Careers',options),
    err=>err.code==='ROBOTS_UNAVAILABLE' && err.retryAfterMs>120000);
  assert.equal(workdayReady(Date.now()+100000),false);
  await assert.rejects(fetchRobotsAllowed('https://second.wd1.myworkdayjobs.com/Jobs',options),{code:'RATE_LIMITED'});
  assert.ok((await fetchRobotsAllowed('https://unrelated.org/jobs',options)).ok);
  assert.deepEqual(requested,['first.wd5.myworkdayjobs.com/robots.txt','unrelated.org/robots.txt','unrelated.org/jobs']);
});
