import test from 'node:test';
import assert from 'node:assert/strict';
import {isOfficialApplicationURL} from '../shared/jobs.js';
import {collectLocalListings, collectPublicListings, identifyCareerBoard, identifyCareerProvider} from '../server/ats-connectors.js';
import {recordsFromListings, runDueSourceSync, syncVerifiedSource, validateSourceInput} from '../server/verified-monitor.js';
import {startMonitorWorker} from '../server/monitor-worker.js';

const now = '2026-11-20T12:00:00.000Z';
const greenhouse = {
  id:11, company_id:7, provider:'greenhouse', board_id:'acme',
  career_url:'https://boards.greenhouse.io/acme', poll_interval_minutes:360, monitoring_enabled:false
};
const response = (payload) => new Response(JSON.stringify(payload));
const posting = {
  id:123, title:'Software Engineering Intern',
  absolute_url:'https://boards.greenhouse.io/acme/jobs/123',
  location:{name:'Bengaluru, India'}, content:'<p>12 week internship</p>',
  updated_at:'2026-11-19T10:00:00Z'
};

test('official source configuration discovers board IDs, applies connector intervals and keeps explicit settings', () => {
  const input = {provider:'greenhouse', boardId:'acme', careerUrl:greenhouse.career_url};
  assert.equal(validateSourceInput(input).poll_interval_minutes, 15);
  assert.deepEqual(validateSourceInput({...input, pollIntervalMinutes:180}), {
    provider:'greenhouse', board_id:'acme', career_url:greenhouse.career_url, poll_interval_minutes:180
  });
  assert.throws(() => validateSourceInput({...input, boardId:'other'}), /must match/);
  assert.throws(() => validateSourceInput({...input, careerUrl:'https://example.org/acme'}), /must match/);
  assert.throws(() => validateSourceInput({...input, pollIntervalMinutes:0}), /between 15 minutes/);
  assert.throws(() => validateSourceInput({
    provider:'smartrecruiters', careerUrl:'https://careers.smartrecruiters.com/Acme', pollIntervalMinutes:15
  }), /between 60 minutes/);
  assert.equal(identifyCareerBoard('https://jobs.eu.lever.co/acme/123/apply').boardId, 'acme');
  assert.equal(identifyCareerProvider('https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite'), 'workday');
  assert.equal(identifyCareerBoard('https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite'), null);
  assert.equal(identifyCareerBoard('https://boards.greenhouse.io/internal'), null);
});

test('application links must be official and job-specific', () => {
  assert.equal(isOfficialApplicationURL('greenhouse', 'https://boards.greenhouse.io/acme'), false);
  assert.equal(isOfficialApplicationURL('greenhouse', 'https://boards.greenhouse.io/acme/jobs/123'), true);
  assert.equal(isOfficialApplicationURL('lever', 'https://jobs.lever.co/acme'), false);
  assert.equal(isOfficialApplicationURL('lever', 'https://jobs.lever.co/acme/abc-123'), true);
  assert.equal(isOfficialApplicationURL('ashby', 'https://user@jobs.ashbyhq.com/acme/abc'), false);
});

function fakeClient(sources = [greenhouse]) {
  return {
    requests:[],
    async rpc(name, args) {
      this.requests.push({name,args});
      switch (name) {
        case 'claim_radar_sources':
          return {data:sources, error:null};
        case 'reconcile_radar_source':
          return {data:{checkedAt:args.p_checked_at, active:args.p_records.length, added:args.p_records.length, updated:0, closed:0}, error:null};
        default:
          return {data:true, error:null};
      }
    }
  };
}

test('manual source sync uses the source lease and submits globally normalized jobs in one atomic reconciliation', async () => {
  const client = fakeClient();
  const result = await syncVerifiedSource(client, greenhouse, {
    now, fetcher:async () => response({jobs:[posting,{
      id:456, title:'Senior Forward Deployed Engineer (Full-time)',
      absolute_url:'https://job-boards.greenhouse.io/acme/jobs/456',
      location:{name:'Toronto, Canada; Dublin, Ireland'},
      content:'Requirements: 5+ years of relevant experience.'
    }]})
  });
  assert.deepEqual(result, {checkedAt:now, active:2, added:2, updated:0, closed:0});
  assert.equal(greenhouse.monitoring_enabled, false);
  assert.deepEqual(client.requests.map(({name}) => name), ['claim_radar_sources','reconcile_radar_source']);
  const [claim, reconcile] = client.requests.map(({args}) => args);
  assert.equal(claim.p_source_id, 11);
  assert.equal(claim.p_lease_token, reconcile.p_lease_token);
  const [intern, senior] = reconcile.p_records;
  assert.equal(intern.title, intern.original_title);
  assert.equal(intern.job_type, 'internship');
  assert.equal(intern.experience_level, 'student');
  assert.equal(intern.country, 'India');
  assert.equal(intern.salary_text, null);
  assert.equal(senior.employment_type, 'full_time');
  assert.equal(senior.experience_level, 'senior');
  assert.equal(senior.experience_min_years, 5);
  assert.equal(senior.job_category, 'fde');
  assert.deepEqual(senior.countries, ['Canada','Ireland']);
});

test('a posting with a non-official application link preserves the existing snapshot and records a failure', async () => {
  const client = fakeClient();
  await assert.rejects(syncVerifiedSource(client, greenhouse, {
    now, fetcher:async () => response({jobs:[{...posting, absolute_url:'https://example.org/apply/123'}]})
  }), /job-specific official application URL/);
  assert.deepEqual(client.requests.map(({name}) => name), ['claim_radar_sources','fail_radar_source']);
  assert.equal(client.requests[1].args.p_source_id, 11);
});

test('scheduled source claims include pending sources and respect the recorded Retry-After', async () => {
  const client = fakeClient([{...greenhouse, monitoring_enabled:true, is_verified:false}]);
  const results = await runDueSourceSync(client, {
    now, fetcher:async () => new Response(null, {status:429, headers:{'Retry-After':'120'}})
  });
  assert.equal(results[0].status, 'rejected');
  assert.equal(client.requests[0].args.p_source_id, null);
  assert.equal(client.requests[1].args.p_retry_after_seconds, 120);
  await assert.rejects(syncVerifiedSource(fakeClient([]), greenhouse, {now}), {status:409});
});

test('a total mismatch never reaches the snapshots transaction', async () => {
  const client = fakeClient();
  await assert.rejects(syncVerifiedSource(client, greenhouse, {
    now, fetcher:async () => response({jobs:[posting], meta:{total:2}})
  }), /incomplete or invalid/);
  assert.equal(client.requests.some(({name}) => name === 'reconcile_radar_source'), false);
});

test('local checks require a live 304 for a matching snapshot and still expire deadlines', async () => {
  const ashby = sourceFrom({provider:'ashby', careerUrl:'https://jobs.ashbyhq.com/test304'});
  const calls = [];
  const replies = [
    Response.json({jobs:[
      {title:'Data Intern', jobUrl:'https://jobs.ashbyhq.com/test304/abc', applicationDeadline:'2026-11-21T12:00:00Z'},
      {title:'Senior Developer', jobUrl:'https://jobs.ashbyhq.com/test304/def'}
    ]}, {headers:{etag:'W/"first"'}}),
    new Response(null, {status:304}),
    new Response(null, {status:503}),
    new Response(null, {status:304, headers:{etag:'"other"'}}),
    Response.json({jobs:[]}, {headers:{etag:'"second"'}}),
    new Response(null, {status:304}),
  ];
  const fetcher = async (_, {headers}) => {
    calls.push(headers['If-None-Match']);
    return replies.shift();
  };
  let normalized = 0;
  const check = at => collectLocalListings(ashby, {fetcher, now:at}, rows => {
    normalized++;
    const records = recordsFromListings(ashby, rows, at);
    if (records.length) records.partial = true;
    return records;
  });
  const initial = await check(now);
  assert.equal(initial.length, 1);
  assert.equal(initial[0].status, 'active');
  const revalidated = await check('2026-11-21T12:00:01Z');
  assert.equal(revalidated[0].status, 'expired');
  assert.equal(revalidated.partial, true);
  await assert.rejects(check(now), /HTTP 503/);
  await assert.rejects(check(now), /conflicting validator/);
  assert.deepEqual(await check(now), []);
  assert.deepEqual(await check(now), []);
  assert.deepEqual(calls, [undefined, 'W/"first"', 'W/"first"', 'W/"first"', 'W/"first"', '"second"']);
  assert.equal(normalized, 2);
});

test('local checks cannot replay invalid, unrelated or no-store snapshots', async () => {
  const replies = [
    Response.json({jobs:[], meta:{total:1}}, {headers:{etag:'"invalid"'}}),
    Response.json({jobs:[posting]}, {headers:{etag:'"private"', 'cache-control':'no-store'}}),
    Response.json({jobs:[posting]}, {headers:{etag:'"first"'}}),
    new Response(null, {status:304})
  ];
  const fetcher = async (_, {headers}) => {
    assert.equal(headers['If-None-Match'], undefined);
    return replies.shift();
  };
  const check = source => collectLocalListings(source, {fetcher}, rows => recordsFromListings(source, rows, now));
  await assert.rejects(check(greenhouse), /incomplete/);
  assert.equal((await check(greenhouse)).length, 1);
  assert.equal((await check(greenhouse)).length, 1);
  await assert.rejects(check({...greenhouse, company_website:'https://new.example'}), /HTTP 304/);
});

test('a 429 blocks other boards on the same host until retry, and pacing is abortable', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return new Response(null, {status:429, headers:{'retry-after':'120'}});
  });
  await assert.rejects(collectPublicListings(greenhouse), {retryAfterMs:120000});
  const controller = new AbortController();
  const other = {...greenhouse, board_id:'second', career_url:'https://boards.greenhouse.io/second'};
  const pending = collectPublicListings(other, {signal:controller.signal});
  setTimeout(() => controller.abort(), 300);
  await assert.rejects(pending, {name:'AbortError'});
  assert.equal(calls, 1);
});

test('a closed pooled socket gets one rate-limited retry before a normal board check', async t => {
  const source = sourceFrom({provider:'lever', careerUrl:'https://jobs.eu.lever.co/acme'});
  const starts = [];
  t.mock.method(globalThis, 'fetch', async () => {
    starts.push(Date.now());
    if (starts.length === 1) throw new TypeError('fetch failed', {cause:{code:'UND_ERR_SOCKET'}});
    return response([]);
  });
  assert.deepEqual(await collectPublicListings(source), []);
  assert.equal(starts.length, 2);
  assert.ok(starts[1] - starts[0] >= 245);
});

function sourceFrom(input) {
  return validateSourceInput(input);
}

test('Lever EU and Ashby translate published job records and ignore Ashby unlisted posts', async () => {
  const lever = sourceFrom({provider:'lever', careerUrl:'https://jobs.eu.lever.co/acme'});
  const leverRows = await collectPublicListings(lever, {fetcher:async (url) => {
    assert.match(url, /^https:\/\/api\.eu\.lever\.co\/v0\/postings\/acme/);
    return response([{id:'A', text:'Part-time Backend Engineer', applyUrl:'https://jobs.eu.lever.co/acme/A/apply',
      categories:{location:'Remote', commitment:'Part-time'}, country:'GB', workplaceType:'remote'}]);
  }});
  assert.equal(recordsFromListings(lever, leverRows, now)[0].country, 'United Kingdom');
  const ashby = sourceFrom({provider:'ashby', careerUrl:'https://jobs.ashbyhq.com/acme'});
  const ashbyRows = await collectPublicListings(ashby, {fetcher:async () => response({jobs:[{
    title:'Frontend Engineer', jobUrl:'https://jobs.ashbyhq.com/acme/ABC', location:'Amsterdam',
    address:{postalAddress:{addressCountry:'NL'}}, employmentType:'FullTime',
    workplaceType:'OnSite', applicationDeadline:'2026-11-19T12:00:00Z'
  },{title:'Unlisted', isListed:false}]})});
  const [expired] = recordsFromListings(ashby, ashbyRows, now);
  assert.equal(expired.status, 'expired');
  assert.equal(expired.work_mode, 'onsite');
  assert.equal(expired.country, 'Netherlands');
});

test('SmartRecruiters collects all result pages, then confirms the official details URL', async () => {
  const source = sourceFrom({provider:'smartrecruiters', careerUrl:'https://careers.smartrecruiters.com/Acme'});
  const paths = [];
  const rows = await collectPublicListings(source, {fetcher:async (value) => {
    const url = new URL(value);
    paths.push(url.pathname + url.search);
    if (url.searchParams.has('offset')) {
      const offset = Number(url.searchParams.get('offset'));
      return response({offset, totalFound:2, content:[{id:`job${offset}`, name:'Senior DevOps Engineer'}]});
    }
    const id = url.pathname.split('/').at(-1);
    return response({
      id, location:{city:'Berlin',country:'DE',hybrid:true},
      applyUrl:`https://jobs.smartrecruiters.com/acme/${id}-senior-devops-engineer?oga=true`,
      jobAd:{sections:{jobDescription:{text:'<p>Work on infrastructure.</p>'}}}
    });
  }});
  assert.equal(paths.length, 4);
  assert.equal(paths.some((path) => path.includes('offset=1')), true);
  const records = recordsFromListings(source, rows, now);
  assert.equal(records.length, 2);
  assert.equal(records[0].work_mode, 'hybrid');
  assert.equal(records[0].country, 'Germany');
  assert.equal(records[0].description, 'Work on infrastructure.');
});

test('large local SmartRecruiters boards read the index in full and mark detail samples partial', async () => {
  const source = sourceFrom({provider:'smartrecruiters', careerUrl:'https://careers.smartrecruiters.com/Acme'});
  const pages = [];
  const details = [];
  const fetcher = async value => {
    const url = new URL(value);
    if (url.searchParams.has('offset')) {
      const offset = Number(url.searchParams.get('offset'));
      pages.push(offset);
      return response({offset, totalFound:101, content:offset === 0
        ? Array.from({length:100}, (_, id) => ({id, name:'Senior Developer'}))
        : [{id:100, name:'Data Intern'}]});
    }
    const id = url.pathname.split('/').at(-1);
    details.push(id);
    return response({id, postingUrl:'https://jobs.smartrecruiters.com/Acme/' + id});
  };
  const jobs = await collectLocalListings(source, {fetcher}, rows => recordsFromListings(source, rows, now));
  assert.deepEqual(pages, [0, 100]);
  assert.equal(details.length, 20);
  assert.equal(details[0], '100');
  assert.equal(jobs.partial, true);
  assert.equal(jobs[0].title, 'Data Intern');
});

test('Recruitee parses published careers XML and Workable accepts official redirect responses', async () => {
  const recruitee = sourceFrom({provider:'recruitee', careerUrl:'https://acme.recruitee.com/'});
  const recruiteeRows = await collectPublicListings(recruitee, {fetcher:async () => new Response(
    '<hash><offers><offer><id>52</id><title>Graduate Trainee</title><country-code>SG</country-code>' +
    '<careers-apply-url>https://acme.recruitee.com/o/trainee/c/new</careers-apply-url>' +
    '<hybrid>true</hybrid><status>published</status></offer></offers></hash>'
  )});
  const [trainee] = recordsFromListings(recruitee, recruiteeRows, now);
  assert.equal(trainee.job_type, 'graduate');
  assert.equal(trainee.country, 'Singapore');
  assert.equal(trainee.work_mode, 'hybrid');
  await assert.rejects(collectPublicListings(recruitee, {fetcher:async () => new Response(
    '<!DOCTYPE hash [<!ENTITY x "example text">]><hash><offers/></hash>'
  )}), /document type declaration/);

  const workable = sourceFrom({provider:'workable', careerUrl:'https://apply.workable.com/acme/'});
  const workableRows = await collectPublicListings(workable, {fetcher:async (url) => {
    if (url.startsWith('https://www.workable.com')) {
      return new Response(null,{status:301,headers:{location:'https://apply.workable.com/api/v1/widget/accounts/acme?details=true'}});
    }
    return response({jobs:[{shortcode:'AB12', title:'Senior Application Security Engineer',
      city:'Melbourne', state:'', country:'Australia', telecommuting:true,
      application_url:'https://apply.workable.com/j/AB12/apply', employment_type:'Full-time',
      published_on:'2026-11-16'}]});
  }});
  const [security] = recordsFromListings(workable, workableRows, now);
  assert.equal(security.country, 'Australia');
  assert.equal(security.job_category, 'cybersecurity');
  assert.equal(security.employment_type, 'full_time');
});

test('approved custom JSON feeds require a full snapshot and deduplicate job-specific URLs', async () => {
  const input = {provider:'custom', careerUrl:'https://acme.org/careers', feedUrl:'https://acme.org/public-jobs.json'};
  assert.throws(() => sourceFrom(input), /Confirm employer permission/);
  assert.throws(() => sourceFrom({...input, feedAuthorized:true, feedUrl:'https://another.org/public.json'}), /same HTTPS origin/);
  const source = sourceFrom({...input, feedAuthorized:true});
  await assert.rejects(collectPublicListings(source, {fetcher:async () => response({jobs:[]})}), /complete jobs snapshot/);
  const listing = {title:'Cloud Engineer', application_url:'https://acme.org/careers/123', employment_type:'contract'};
  const raw = await collectPublicListings(source, {fetcher:async () => response({
    complete:true, jobs:[listing,{...listing, application_url:listing.application_url + '?utm_source=source'}]
  })});
  const records = recordsFromListings(source, raw, now);
  assert.equal(records.length, 1);
  assert.match(records[0].external_job_id, /^url:[a-f\d]{64}$/);
  assert.equal(records[0].employment_type, 'contract');
});

test('worker can be paused without polling a career source and still applies known deadlines', async () => {
  const client = fakeClient([]);
  let ran;
  const paused = new Promise((resolve) => { ran = resolve; });
  const stop = startMonitorWorker(client, {beforeTick:async () => {
    ran();
    return false;
  }});
  await paused;
  stop();
  assert.deepEqual(client.requests.map(({name}) => name), ['expire_radar_deadlines']);
});

test('India detail requests progress across polls and use only listings still in the live index', async () => {
  const source = sourceFrom({provider:'smartrecruiters', careerUrl:'https://careers.smartrecruiters.com/Acme'});
  let index = Array.from({length:24}, (_,i) => ({
    id:String(i), name:'Software Developer', jobAdId:'version-' + i, releasedDate:now,
    experienceLevel:{id:i === 23 ? 'internship' : 'mid_senior_level'}, location:{country:'in'},
  }));
  const calls = [];
  const fetcher = async value => {
    const url = new URL(value);
    if (url.searchParams.has('offset')) {
      assert.equal(url.searchParams.get('country'), 'in');
      return response({offset:0, totalFound:index.length, content:index});
    }
    const id = url.pathname.split('/').at(-1);
    calls.push(id);
    return response({id, postingUrl:'https://jobs.smartrecruiters.com/Acme/' + id,
      jobAd:{sections:{jobDescription:{text:'Qualifications'}}}});
  };
  const read = (time=now) => collectLocalListings(source, {fetcher, indiaOnly:true, now:time}, rows => rows);
  const first = await read();
  assert.equal(calls[0],'23');
  assert.equal(first[0].employment,'Internship');
  assert.equal(first.partial,true);
  assert.equal(calls.length,20);
  const next = await read();
  assert.equal(next.length,24);
  assert.equal(calls.length,24);
  assert.equal(next.partial,undefined);
  index.pop();
  index[2].jobAdId = 'new-release';
  const changed = await read();
  assert.equal(changed.length,23);
  assert.ok(!changed.some(r=>r.id==='23'));
  assert.deepEqual(calls.slice(24), ['2']);
  assert.equal((await read('2026-11-20T13:00:00Z')).partial,true);
  assert.equal(calls.length,45);
});

test('one withdrawn SmartRecruiters detail cannot take the employer offline or confirm a closure', async () => {
  const source=sourceFrom({provider:'smartrecruiters', careerUrl:'https://careers.smartrecruiters.com/Acme'});
  const load = (withdrawAll=false) => collectLocalListings(source,{indiaOnly:true,fetcher:async value=>{
    const url=new URL(value);
    if (url.searchParams.has('offset')) return response({offset:0,totalFound:2,content:[
      {id:'1',name:'Data Intern'}, {id:'2',name:'Software Intern'},
    ]});
    if (withdrawAll || url.pathname.endsWith('/1')) return new Response(null,{status:404});
    return response({id:'2',postingUrl:'https://jobs.smartrecruiters.com/Acme/2'});
  }},rows=>rows);
  const result=await load();
  assert.equal(result.partial,true);
  assert.deepEqual(result.map(row=>row.id),['2']);
  await assert.rejects(load(true),/No SmartRecruiters job details/);
});
