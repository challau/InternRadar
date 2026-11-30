import test from 'node:test';
import assert from 'node:assert/strict';
import { searchGlobalJobs, searchVerifiedJobs } from '../server/job-search.js';

test('job search clamps result windows and maps filters to the RPC', async () => {
  let called;
  const client = {
    async rpc(name, args) {
      called = { name, args };
      return { data: { total: 1, items: [{ id: 8 }] }, error: null };
    }
  };
  const result = await searchVerifiedJobs(client, {
    q: '  Software Engineer Intern  ',
    type: 'full_time',
    work_mode: 'remote',
    experience: '0-2',
    sort: 'newest',
    page: '9999999',
    limit: '5000'
  });
  assert.equal(result.page, 1_000_000);
  assert.equal(result.pageSize, 50);
  assert.deepEqual(result.items, [{ id: 8 }]);
  assert.equal(called.name, 'search_verified_jobs');
  assert.equal(called.args.p_query, 'Software Engineer Intern');
  assert.equal(called.args.p_job_type, null);
  assert.equal(called.args.p_employment_type, 'full_time');
  assert.equal(called.args.p_experience_min, 0);
  assert.equal(called.args.p_experience_max, 2);
  assert.equal(called.args.p_offset, 49_999_950);
});

test('search reports an uninitialized migration rather than returning fake jobs', async () => {
  const client = {
    async rpc() {
      return { data: null, error: { code: 'PGRST202' } };
    }
  };
  await assert.rejects(
    searchVerifiedJobs(client, {}),
    { status: 503, message: 'Verified job search is not initialized. Apply the Supabase jobs migration first.' }
  );
});

test('early-career search sends role intent and pagination to the database', async () => {
  const calls = [];
  const client = {
    async rpc(name, args) {
      calls.push({ name, args });
      return { data: { total: 32, items: [{ id: 8, opportunity_type: 'internship' }] }, error: null };
    }
  };
  const results = await searchGlobalJobs(client, {
    q: 'SDE intern in India', scope: 'early-career', company_id: '32', page: '2', limit: '10'
  });
  await searchGlobalJobs(client, { q: 'fresher', scope: 'early-career' });
  await searchGlobalJobs(client, { q: 'Backend developer', scope: 'early-career' });
  await searchGlobalJobs(client, { q: 'talent', type: 'full_time' });
  assert.deepEqual(results, { items: [{ id: 8, opportunity_type: 'internship' }], total: 32, page: 2, pageSize: 10 });
  assert.equal(calls[0].name, 'search_global_jobs');
  assert.equal(calls[0].args.p_query, 'SDE in India');
  assert.equal(calls[0].args.p_company_id, '32');
  assert.equal(calls[0].args.p_job_type, 'early_career_internship');
  assert.equal(calls[0].args.p_offset, 10);
  assert.equal(calls[1].args.p_job_type, 'early_career_fresher');
  assert.equal(calls[1].args.p_query, null);
  assert.equal(calls[2].args.p_job_type, 'early_career');
  assert.equal(calls[3].args.p_employment_type, 'full_time');
});
