import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { identifyCareerBoard } from '../server/ats-connectors.js';
import { identifyExtraBoard } from '../server/extra-careers.js';
import { identifyWorkdayBoard } from '../server/workday.js';

test('bundled job boards have unique employers and canonical public board identities', async () => {
  const data = name => readFile(new URL('../data/' + name, import.meta.url), 'utf8');
  const directory = new Set((await data('companies.jsonl')).trim().split(/\r?\n/).map(line => JSON.parse(line).name));
  const boards = JSON.parse(await data('seed-boards.json'));
  const employers = new Set();
  const sources = new Set();
  assert.ok(boards.length > 0);
  for (const { name, website, provider, boardId, careerUrl } of boards) {
    assert.ok(directory.has(name), 'Missing directory entry for ' + name);
    const employer = name.trim().toLowerCase();
    assert.ok(!employers.has(employer), 'Duplicate seed for ' + name);
    employers.add(employer);

    if (website) {
      const url = new URL(website);
      assert.equal(url.protocol, 'https:');
      assert.doesNotMatch(url.hostname, /(^|\.)(?:bit\.ly|linkedin\.com|linktr\.ee|outscal\.com)$/i);
    }
    const source = identifyCareerBoard(careerUrl) || identifyWorkdayBoard(careerUrl) || identifyExtraBoard(careerUrl);
    assert.deepEqual(source, { provider, boardId, careerUrl }, 'Invalid board for ' + name);
    const key = provider + ':' + boardId.toLowerCase();
    assert.ok(!sources.has(key), 'Board assigned to multiple employers ' + key);
    sources.add(key);
  }
});
