import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fetchRobotsAllowed, parsePublicUrl } from './company-network.js';
import { noDiscovery, provesCompanyIdentity } from './company-discovery.js';

function load(dataDir, file) {
  try { return JSON.parse(readFileSync(path.join(dataDir, file), 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

export function attachCareerLeads(companies, dataDir) {
  const byName = new Map(companies.map(c => [c.name, c]));
  for (const row of load(dataDir, 'official-careers.json')) {
    const company = byName.get(row.name);
    if (!company) continue;
    company.officialPage = parsePublicUrl(row.careersUrl).href;
    company.evidenceUrl = parsePublicUrl(row.evidenceUrl).href;
    if (!company.website) company.website = parsePublicUrl(row.website).href;
  }
  for (const {name, page, boardUrl} of load(dataDir, 'career-leads.json')) {
    const company = byName.get(name);
    if (!company || company.provider || company.structuredCareers) continue;
    if (page) company.pageLead = parsePublicUrl(page).href;
    if (boardUrl && !company.officialPage) company.boardLead = parsePublicUrl(boardUrl).href;
  }
}

// A directory link is a research lead. Require the employer's identity on
// the live tenant page before allowing an unlinked board into the feed queue.
export async function verifyBoardLead(company, source, options) {
  if (!source || !company.boardLead || company.provider || company.structuredCareers) return null;
  const url = parsePublicUrl(source.careerUrl);
  const response = await (options.fetchPage || fetchRobotsAllowed)(url.href, {
    signal: options.signal, allowedHosts: new Set([url.hostname]), headers: {accept:'text/html'},
  });
  if (!response.ok || !/text\/html/i.test(response.headers.get('content-type') || '')) return null;
  const destination = parsePublicUrl(response.url || url);
  if (destination.origin !== url.origin ||
      destination.pathname.replace(/\/$/, '') !== url.pathname.replace(/\/$/, '')) return null;
  const html = await response.text();
  if (noDiscovery(response, html) || !provesCompanyIdentity(company.name, destination, html, true)) return null;
  // Short, common names can identify multiple employers. Require a link
  // back to their recorded corporate website in these cases.
  if (company.name.replace(/[^a-z0-9]/gi, '').length < 6) {
    if (!company.website) return null;
    const host = new URL(company.website).hostname.replace(/^www\./,'');
    const linked = [...html.matchAll(/href=["']https:\/\/([^/"'?#]+)/ig)]
      .some(([,value]) => value.toLowerCase().replace(/^www\./,'') === host);
    if (!linked) return null;
  }
  return { status:'verified', careers_url:source.careerUrl, source };
}
