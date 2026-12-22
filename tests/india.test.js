import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { indiaLocation } from '../server/india.js';
import { createLocalStore } from '../server/local-store.js';
import { classifyEarlyCareerRole, scoreRoleMatch } from '../shared/early-career.js';
import { recordsFromListings } from '../server/verified-monitor.js';
import { normalizeStructuredPostings } from '../server/structured-careers.js';
import { collectLocalListings, identifyCareerBoard } from '../server/ats-connectors.js';
import { verifyBoardLead } from '../server/career-leads.js';
import { parsePublicUrl } from '../server/company-network.js';

const dataset = file => readFile(new URL('../data/' + file, import.meta.url), 'utf8');

test('accept all states and territories plus city-only listings and explicitly India-eligible remote jobs', async () => {
  const names = Object.keys(JSON.parse(await dataset('india-locations.json')));
  assert.equal(names.length, 36);
  for (const location of [...names, 'Delhi NCR', 'Bengaluru', 'Bangalore', 'Gurugram', 'Gurgaon',
    'Kochi', 'Thiruvananthapuram', 'Jaipur', 'Hyderabad', 'Shimla', 'Panaji', 'Lucknow', 'Bhopal',
    'Chhatrapati Sambhajinagar', 'Chandigarh', 'Guwahati', 'Aizawl', 'Bhubaneswar', 'Puducherry',
    'Agartala', 'Shillong', 'Itanagar', 'Kohima', 'Imphal', 'Gangtok', 'Ranchi', 'Kolkata', 'Patna',
    'Srinagar', 'Dehradun', 'Chennai', 'Leh', 'Port Blair', 'Indore', 'Ahmedabad', 'Remote India',
    'Dispur', 'Kavaratti', 'Silvassa', 'Gandhinagar', 'Jammu', 'Daman', 'Amaravati', 'Raipur',
    'Nava Raipur', 'Trichy', 'New Delhi', 'Gairsain', 'Dharamshala', 'Sri Vijaya Puram']) {
    assert.ok(indiaLocation({location}), location);
  }
  for (const country of ['in','IN','IND','India']) {
    assert.ok(indiaLocation({country,location:'Remote'}).includes('India'));
  }
  assert.equal(indiaLocation({location:'Seattle · Chennai · Toronto · Mumbai'}),'Chennai · Mumbai');
});

test('India eligibility is evaluated per location even for a foreign primary office', () => {
  const source = {provider:'lever',board_id:'acme',career_url:'https://jobs.lever.co/acme'};
  const listings = [{
    title:'Data Intern', id:'1', urls:['https://jobs.lever.co/acme/1'],
    locations:[{text:'Hyderabad',country:'PK'}, ...Array(36).fill({text:'Seattle',country:'US'}), 'Panaji'],
  }];
  const [row] = recordsFromListings(source, listings, new Date().toISOString(), indiaLocation);
  assert.equal(row.location_text, 'Panaji');
  assert.equal(indiaLocation(row), 'Panaji');
  assert.ok(scoreRoleMatch({location:'Bangalore'},'Bengaluru'));
  assert.ok(scoreRoleMatch({location:'Gurugram'},'Gurgaon'));
});

test('explicit remote applicant eligibility takes precedence over hiring office address', () => {
  const posting = {
    title:'Design Intern', url:'/jobs/124', jobLocationType:'TELECOMMUTE',
    jobLocation:{address:{addressCountry:'India'}},
  };
  function location(...countries) {
    const [row] = normalizeStructuredPostings([{
      ...posting, applicantLocationRequirements:countries.map(name=>({'@type':'Country', name})),
    }], 'https://example.com/jobs', 'https://example.com');
    return indiaLocation(row);
  }
  assert.equal(location('Germany','IN'),'India');
  assert.equal(location('Germany'),null);
});

test('no implicit India from employer, ambiguous remote jobs, same-name foreign locations or exclusions', () => {
  for (const location of ['Remote', 'Remote APAC', 'Remote worldwide', 'Asia', 'Indianapolis, Indiana',
    'India excluded', 'Remote except India', 'Hyderabad, Sindh, Pakistan', 'Delhi, Ontario',
    'Delhi, ON', 'Bali, Indonesia', 'Seoul, Korea', 'London', 'Singapore', 'Berlin', 'Pune, USA']) {
    assert.equal(indiaLocation({location,description:'Our offices in India'}), null, location);
  }
  assert.equal(indiaLocation({location:'Hyderabad', country:'PK'}),null);
  assert.equal(indiaLocation({location:'Remote',country:'US'}),null);
  assert.equal(classifyEarlyCareerRole({title:'Junior Software Engineer (1-3 Years)'}),null);
  assert.equal(classifyEarlyCareerRole({title:'DataOps Engineer I',description:'2 - 4 years track record of relevant work experience'}),null);
  assert.equal(classifyEarlyCareerRole({title:'Graduate Engineer (0-2 years)'}),'fresher');
});

test('only India positions survive a global-state upgrade and every directory, search and detail view', async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'india-only-'));
  t.after(() => rm(dataDir,{recursive:true,force:true}));
  const config = {dataDir, statePath:path.join(dataDir,'state.json')};
  await writeFile(path.join(dataDir,'companies.jsonl'),JSON.stringify({name:'Example',country:'USA'}));
  const companyId = 'example-1';
  const jobs = ['Delhi','Remote','Sydney'].map((location,i) => ({
    id:companyId + ':' + i, companyId, location, title:'Data Intern', roleType:'internship', status:'active', externalId:String(i),
  }));
  await writeFile(config.statePath,JSON.stringify({companies:[],jobs}));
  const store = await createLocalStore(config);
  assert.equal(store.queryRoles().total,1);
  assert.equal(store.queryRoles({country:'United States'}).total,0);
  assert.equal(store.getCompany(companyId).roles[0].location,'Delhi');
  store.reconcileCompanyJobs(companyId, ['Nagpur','Hyderabad, Pakistan','Agra','Remote','London'].map((location,i) => ({
    external_job_id:String(i), title:'Engineering Intern', location_text:location,
  })));
  assert.equal(store.getStatus().locationScope,'India');
  assert.equal(store.getStatus().totalRoles,2);
  assert.equal(store.queryRoles({country:'India',group:'company'}).roleTotal,2);
  assert.equal(store.queryCompanies({includeRoles:'yes'}).items[0].roles.length,2);
  await store.flush();
  assert.deepEqual((await createLocalStore(config)).getCompany(companyId).roles.map(r=>r.location).sort(),['Agra','Nagpur']);
});

test('SmartRecruiters local checks request all of India without a city restriction', async () => {
  const source = {provider:'smartrecruiters', board_id:'Acme', career_url:'https://careers.smartrecruiters.com/Acme'};
  const fetcher = async value => {
    const params = new URL(value).searchParams;
    assert.equal(params.get('country'),'in');
    assert.ok(!params.has('city'));
    return Response.json({content:[],totalFound:0,offset:0});
  };
  assert.deepEqual(await collectLocalListings(source,{indiaOnly:true,fetcher},rows=>rows),[]);
});

test('directory suggestions alone cannot verify a source or borrow an unrelated employer board', async () => {
  const company = {name:'Example Labs',boardLead:'https://jobs.lever.co/examplelabs',website:'https://examplelabs.com/'};
  const board = identifyCareerBoard(company.boardLead);
  const check = title => verifyBoardLead(company,board,{fetchPage:async () =>
    new Response('<title>' + title + '</title>',{headers:{'Content-Type':'text/html'}})});
  assert.equal(await check('Unrelated company jobs'),null);
  assert.equal((await check('Careers at Example Labs')).source.boardId,'examplelabs');
  const names = new Set((await dataset('companies.jsonl')).trim().split('\n').map(line=>JSON.parse(line).name));
  for (const file of ['official-careers.json','career-leads.json']) {
    const entries = JSON.parse(await dataset(file));
    assert.equal(new Set(entries.map(c=>c.name)).size,entries.length);
    for (const entry of entries) {
      assert.ok(names.has(entry.name));
      for (const [key,value] of Object.entries(entry)) if (key !== 'name') assert.ok(parsePublicUrl(value));
    }
  }
});

test('distinguish country codes from homonyms and remote eligibility exclusions', () => {
  for (const location of ['Remote (IND)', 'Remote - IND', 'IND']) {
    assert.match(indiaLocation({location}), /India/);
  }
  for (const location of ['Hyderabad, PK', 'Hyderabad (PAK)', 'Remote excluding candidates from India',
    'Remote outside of India', 'Remote except for India', 'India (not eligible)', 'Remote - India not allowed',
    'Remote except IND', 'Indianapolis, IN']) {
    assert.equal(indiaLocation({location}), null, location);
  }
  assert.equal(indiaLocation({country:'IN',location:'India (not eligible)'}), null);
  assert.equal(indiaLocation({location:'Hyderabad, PK / Hyderabad, Telangana'}), 'Hyderabad, Telangana');
});
