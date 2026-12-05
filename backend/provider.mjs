import {readFileSync} from 'node:fs';
import {collectPublicListings, identifyCareerBoard} from '../server/ats-connectors.js';
import {recordsFromListings} from '../server/verified-monitor.js';

const input = JSON.parse(readFileSync(0, 'utf8'));
try {
  if (input.action === 'identify') {
    console.log(JSON.stringify(input.urls.map(url => identifyCareerBoard(url))));
  } else if (input.action === 'discover') {
    const {discoverOfficialSource} = await import('../server/company-discovery.js');
    console.log(JSON.stringify(await discoverOfficialSource(input.name, input, {search: async () => [], signal: AbortSignal.timeout(25000)})));
  } else {
    const {source} = input;
    const listings = await collectPublicListings(source, {signal: AbortSignal.timeout(100_000)});
    const records = recordsFromListings(source, listings, new Date().toISOString());
    console.log(JSON.stringify(records));
  }
} catch (error) {
  console.error(JSON.stringify({message:error.message, retrySeconds:Math.ceil((error.retryAfterMs || 0)/1000)}));
  process.exitCode = 1;
}
