import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fetchRobotsAllowed, parsePublicUrl } from './company-network.js';
import { identifyCareerBoard, readBoardEmployer } from './ats-connectors.js';
import { discoveryLinks, noDiscovery, provesCompanyIdentity } from './company-discovery.js';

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
    if (boardUrl) company.boardLead = parsePublicUrl(boardUrl).href;
  }
}

// A directory link is a research lead. Require the employer's identity on
// the live tenant page before allowing an unlinked board into the feed queue.
export async function verifyBoardLead(company, source, options) {
  if (!source || !company.boardLead || company.provider || company.structuredCareers) return null;
  const url = parsePublicUrl(source.careerUrl);
  const expected = identifyCareerBoard(company.boardLead);
  if (expected && expected.careerUrl !== source.careerUrl) return null;
  const compact = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const brand = compact(company.name);
  const domain = company.website && new URL(company.website).hostname.replace(/^www\./, '').split('.')[0];
  // Require the directory brand, corporate domain, tenant and employer-provided
  // name to agree. A URL or a successful HTTP response alone is insufficient.
  if (expected && ['greenhouse','smartrecruiters'].includes(source.provider) &&
      brand.length >= 6 && brand === compact(source.boardId) && brand === compact(domain) &&
      (!options.fetchPage || options.fetcher)) {
    try {
      const name = await readBoardEmployer(source, options);
      if (compact(name) === brand) return { status:'verified', careers_url:source.careerUrl, source };
      if (name) return null;
    } catch (error) {
      if (options.signal?.aborted || error.retryAfterMs) throw error;
      return null;
    }
  }
  const response = await (options.fetchPage || fetchRobotsAllowed)(url.href, {
    signal: options.signal, allowedHosts: new Set([url.hostname]), headers: {accept:'text/html'},
  });
  if (!response.ok || !/text\/html/i.test(response.headers.get('content-type') || '')) return null;
  const destination = parsePublicUrl(response.url || url);
  if (destination.origin !== url.origin ||
      destination.pathname.replace(/\/$/, '') !== url.pathname.replace(/\/$/, '')) return null;
  const html = await response.text();
  if (noDiscovery(response, html) || !provesCompanyIdentity(company.name, destination, html, true)) return null;
  // A common name or an alternative to a known official site needs a link
  // back to the employer. Ignore URLs in scripts, comments and other attributes.
  if (company.officialPage || brand.length < 6) {
    if (!company.website) return null;
    const host = new URL(company.website).hostname.replace(/^www\./,'');
    const visible = html.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
    const linked = discoveryLinks(visible, destination).some(({url}) =>
      url.hostname.replace(/^www\./,'') === host);
    if (!linked) return null;
  }
  return { status:'verified', careers_url:source.careerUrl, source };
}
