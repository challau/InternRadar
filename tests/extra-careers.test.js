import test from 'node:test';
import assert from 'node:assert/strict';
import { identifyExtraBoard, readExtraBoard, isExtraProvider } from '../server/extra-careers.js';

const bamboo = identifyExtraBoard('https://acme.bamboohr.com/jobs/');
const personio = identifyExtraBoard('https://acme.jobs.personio.de/');
const fetchPage = body => async () => new Response(body);

test('recognize tenant boards and reject platform roots, credentials and unrelated routes', () => {
  for (const url of ['https://jobs.jobvite.com/', 'https://www.bamboohr.com/', 'https://api.breezy.hr/',
    'https://acme.bamboohr.com/login', 'https://acme.bamboohr.com.bad.example.org/',
    'http://acme.bamboohr.com/', 'https://me@acme.teamtailor.com/jobs']) {
    assert.equal(identifyExtraBoard(url), null);
  }
  assert.equal(bamboo.careerUrl, 'https://acme.bamboohr.com/careers');
  assert.equal(identifyExtraBoard('https://jobs.jobvite.com/careers/acme/jobs').boardId, 'jobs.jobvite.com/acme');
  assert.ok(isExtraProvider('personio'));
  assert.equal(isExtraProvider('workday'), false);
});

test('BambooHR uses only public matching tenant job IDs and localized metadata', async () => {
  const job = {id:'842', jobOpeningName:'Analytics Intern', location:{city:'Mumbai'}, atsLocation:{country:'IN'}};
  const [row] = await readExtraBoard(bamboo, {fetchPage:async (url, opts) => {
    assert.equal(url, 'https://acme.bamboohr.com/careers/list');
    assert.deepEqual([...opts.allowedHosts], ['acme.bamboohr.com']);
    return Response.json({meta:{totalCount:1},result:[job]});
  }});
  assert.equal(row.application_url, 'https://acme.bamboohr.com/careers/842');
  assert.equal(row.location_text, 'Mumbai, IN');
  assert.equal(row.country, 'IN');
  await assert.rejects(readExtraBoard(bamboo, {fetchPage:fetchPage('{"meta":{"totalCount":1},"result":[]}')}), /incomplete/);
  await assert.rejects(readExtraBoard({...bamboo,boardId:'other.bamboohr.com'}), /do not match/);
});

test('Personio validates the position ID against its XML link and keeps title and office', async () => {
  const xml = '<workzag-jobs><position><id>84</id><name>Graduate Engineer</name><office>Pune, India</office>' +
    '<jobDescriptions><jobDescription><name>About us</name></jobDescription></jobDescriptions>' +
    '<applyUrl>https://acme.jobs.personio.de/job/84</applyUrl></position></workzag-jobs>';
  const [row] = await readExtraBoard(personio, {fetchPage:fetchPage(xml)});
  assert.equal(row.title,'Graduate Engineer');
  assert.equal(row.location_text,'Pune, India');
  await assert.rejects(readExtraBoard(personio, {fetchPage:fetchPage(xml.replace('acme.', 'other.'))}), /does not match/);
  await assert.rejects(readExtraBoard(personio, {fetchPage:fetchPage('<!DOCTYPE xml>' + xml)}), /document type/);
});

test('public job indexes require a direct listing on this precise employer board', async () => {
  for (const [host, path] of [['jobs.jobvite.com/acme','/acme/job/abc123'],
    ['acme.na.teamtailor.com','/jobs/1234-new-grad'], ['acme.applytojob.com','/apply/ABC123/New-Grad'],
    ['acme.breezy.hr','/p/0123456789-new-grad'], ['acme.hire.trakstar.com','/jobs/fk094g/']]) {
    const board = identifyExtraBoard('https://' + host);
    const html = '<a href="/other/job/invalid">Other employer</a><a href="' + path + '">New Grad</a>' +
      '<td class="jv-job-list-location">Bengaluru, India</td><a href="https://other.applytojob.com/apply/123456/Test">Other</a>';
    const rows = await readExtraBoard(board,{fetchPage:fetchPage(html)});
    assert.equal(rows.length,1);
    assert.equal(rows[0].location_text,'Bengaluru, India');
    assert.equal(rows[0].application_url,new URL(path,board.careerUrl).href);
  }
});

test('no-index pages, bad redirects, throttles and empty HTML cannot count as job checks', async () => {
  const board = identifyExtraBoard('https://jobs.jobvite.com/acme');
  await assert.rejects(readExtraBoard(board,{fetchPage:fetchPage('<meta name="robots" content="noindex">')}), /disallows/);
  await assert.rejects(readExtraBoard(board,{fetchPage:fetchPage('Open jobs')}), /no verifiable/);
  await assert.rejects(readExtraBoard(board, {fetchPage:async () =>
    Object.defineProperty(new Response(''), 'url', {value:'https://jobs.jobvite.com/other/'})}), /redirect/);
  await assert.rejects(readExtraBoard(personio, {fetchPage:async () =>
    new Response(null,{status:429,headers:{'retry-after':'120'}})}), {retryAfterMs:120000});
});

test('India-only scope ignores unrelated location text and excludes ambiguous remote roles', async () => {
  const board = identifyExtraBoard('https://jobs.jobvite.com/acme');
  const html = ['Remote', 'London', 'Bengaluru, India', 'Pune'].map((place, i) =>
    '<tr><td><a href="/acme/job/abc12' + i + '">Developer Intern</a></td><td class="jv-job-list-location">' + place + '</td></tr>'
  ).join('');
  const jobs = await readExtraBoard(board, {indiaOnly:true,fetchPage:fetchPage(html)});
  assert.deepEqual(jobs.map(job => job.location_text), ['Bengaluru, India', 'Pune']);
});
