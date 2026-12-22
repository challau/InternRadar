// Usage: node scripts/import-career-leads.mjs /path/to/companies_v2.json
// Source revision, attribution and matching rules are in the README.
import { readFileSync, writeFileSync } from 'node:fs';
import { identifyCareerBoard } from '../server/ats-connectors.js';
import { identifyWorkdayBoard } from '../server/workday.js';
import { identifyExtraBoard } from '../server/extra-careers.js';
import { parsePublicUrl } from '../server/company-network.js';

const rows = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const directory = readFileSync('data/companies.jsonl','utf8').trim().split(/\r?\n/).map(JSON.parse);
const seeds = JSON.parse(readFileSync('data/seed-boards.json','utf8'));
const key = row => row.name.trim().toLowerCase();
const grouped = Object.groupBy(rows.filter(c => c.name), key);
const existing = new Set(seeds.map(key));
const boardKey = c => c.provider + ':' + c.boardId.toLowerCase();
const taken = new Set(seeds.map(boardKey));
const slug = s => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
const root = host => host.replace(/^(?:www|jobs?|careers?|work|join|recruiting)\./i, '');
const clean = value => {
  try {
    const url = parsePublicUrl(String(value).trim().replace(/^http:/i,'https:'));
    url.search = '';
    return url;
  } catch { return null; }
};
const leads = [];
const seenPages = new Set();
for (const company of directory) {
  const matches = grouped[key(company)];
  if (!matches || matches.length !== 1 || existing.has(key(company))) continue;
  const source = matches[0];
  const urls = new Set([...(source.ats_links || []), ...(source.list_urls || [])]);
  const website = clean(company.website);
  const name = slug(company.name);
  if (name.length < 3) continue;
  let page, board;
  for (const link of urls) {
    const url = clean(link);
    if (!url) continue;
    const found = identifyCareerBoard(url.href) || identifyWorkdayBoard(url.href) || identifyExtraBoard(url.href);
    if (found) {
      const tenant = found.provider === 'jobvite' ? found.boardId.split('/')[1] :
        found.provider === 'workday' || identifyExtraBoard(url.href) ? url.hostname.split('.')[0] : found.boardId;
      const labels = [company.name, company.name.replace(/\s+(?:(?:pvt |private )?limited|llc|inc\.?|ltd\.?|gmbh)$/i,'')].map(slug);
      if (labels.some(label => label.length >= 3 && (slug(tenant) === label ||
        (label.length >= 5 && /^(?:jobs|careers|inc|ltd|llc|limited|gmbh|[12])$/.test(slug(tenant).slice(label.length)) && slug(tenant).startsWith(label)))) &&
        !taken.has(boardKey(found))) board ||= found;
    } else if (website && root(url.hostname) === root(website.hostname) &&
        !/(?:linkedin|wellfound|google|workwithindies|facebook|cutshort|youtube|afjv|expertia|twitter|instagram|outscal)\.(?:com|io|in)$/.test(url.hostname) &&
        /(?:^|[./_-])(?:jobs?|careers?|join-us|work-with-us|open-positions|vacancies|karriere|recruitment)(?:[./_-]|$)/i.test(url.hostname + url.pathname) &&
        !seenPages.has(url.href)) {
      page ||= url.href;
    }
  }
  if (!board && !page) continue;
  if (board) taken.add(boardKey(board));
  if (page) seenPages.add(page);
  leads.push({ name:company.name, ...(board && {boardUrl:board.careerUrl}), ...(page && {page}) });
}
writeFileSync('data/career-leads.json', '[\n' + leads.map(c => '  ' + JSON.stringify(c)).join(',\n') + '\n]\n');
console.log(leads.length, 'employers with leads,', leads.filter(x=>x.boardUrl).length, 'hosted boards');
