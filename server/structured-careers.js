import { discoveryLinks, noDiscovery } from './company-discovery.js';
import { createHash } from 'node:crypto';
import { classifyEarlyCareerRole } from '../shared/early-career.js';
import { fetchRobotsAllowed, parsePublicUrl } from './company-network.js';

function hostGroup(host) {
  return host.toLowerCase().replace(/^www\./, '');
}

function officialUrl(value, base, allowedHosts) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = parsePublicUrl(new URL(value, base).href);
    if (!allowedHosts.has(hostGroup(url.hostname))) return null;
    url.hash = '';
    return url.href;
  } catch { return null; }
}

export function structuredJobPostings(html) {
  const jobs = [];
  function visit(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 12 || jobs.length >= 500) return;
    if (Array.isArray(node)) {
      for (const item of node.slice(0, 1000)) visit(item, depth + 1);
      return;
    }
    const types = [node['@type']].flat();
    if (types.some(type => /(?:^|\/)JobPosting$/i.test(String(type)))) jobs.push(node);
    for (const key of ['@graph', 'itemListElement', 'item', 'mainEntity', 'hasPart']) visit(node[key], depth + 1);
  }
  for (const match of String(html).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (!/application\/ld\+json/i.test(match[1]) || match[2].length > 1_000_000) continue;
    try { visit(JSON.parse(match[2])); } catch { /* Ignore malformed metadata. */ }
  }
  return jobs;
}

function plain(value) {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim();
}

function date(value) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

export function normalizeStructuredJobs(html, pageUrl, website, now = Date.now()) {
  return normalizeStructuredPostings(structuredJobPostings(html), pageUrl, website, now);
}

export function normalizeStructuredPostings(postings, pageUrl, website, now = Date.now()) {
  const root = new URL(website);
  const baseHost = hostGroup(root.hostname);
  const allowedHosts = new Set([baseHost]);
  for (const prefix of ['careers.', 'career.', 'jobs.', 'job.', 'work.', 'recruiting.', 'join.']) allowedHosts.add(prefix + baseHost);
  const seen = new Set();
  const records = [];
  for (const job of postings) {
    const title = plain(job.title || job.name);
    const description = plain(job.description);
    const url = officialUrl(job.url || job['@id'], pageUrl, allowedHosts);
    const deadline = date(job.validThrough);
    if (!title || !url || seen.has(url) || (deadline && Date.parse(deadline) <= now)) continue;
    // A career landing page is insufficient as an application link.
    const parsed = new URL(url);
    if (parsed.pathname === '/' || url === pageUrl && !/\/(?:jobs?|positions?|vacancies|opportunities)\/[^/]+/i.test(parsed.pathname)) continue;
    const employment = String([job.employmentType].flat().join(' ')).toLowerCase();
    const type = classifyEarlyCareerRole({ title, description, job_type: /intern/.test(employment) ? 'internship' : null });
    if (!type) continue;
    const location = [job.jobLocation].flat().filter(Boolean).map(place => {
      const address = place.address || {};
      return [address.addressLocality, address.addressRegion, typeof address.addressCountry === 'string' ? address.addressCountry : address.addressCountry?.name].filter(Boolean).join(', ');
    }).filter(Boolean).join(' / ');
    seen.add(url);
    records.push({
      external_job_id: createHash('sha256').update(url).digest('hex').slice(0, 24),
      title, description, application_url: url, application_deadline: deadline,
      posted_at: date(job.datePosted), location_text: location || (job.jobLocationType === 'TELECOMMUTE' ? 'Remote' : null),
      work_mode: job.jobLocationType === 'TELECOMMUTE' ? 'remote' : 'unknown',
      job_type: type, employment_type: type, status: 'active',
    });
  }
  return records;
}

export async function readStructuredCareers(company, options = {}) {
  const website = company.website;
  if (!website || !company.careersUrl) return null;
  const host = hostGroup(new URL(website).hostname);
  const allowedHosts = new Set([host, 'www.' + host]);
  for (const prefix of ['careers.', 'career.', 'jobs.', 'job.', 'work.', 'recruiting.', 'join.']) allowedHosts.add(prefix + host);
  const url = officialUrl(company.careersUrl, website, new Set([...allowedHosts].map(hostGroup)));
  if (!url) return null;
  const fetchPage = options.fetchPage || fetchRobotsAllowed;
  const response = await fetchPage(url, { allowedHosts, signal: options.signal || AbortSignal.timeout(20_000), headers: { accept: 'text/html' } });
  if (!response.ok) throw new Error('Official career page is unavailable.');
  const html = await response.text();
  if (noDiscovery(response, html)) return null;
  return inspectCareerPage({ html, url: new URL(response.url || url) }, website).records;
}

// Only accept direct, same-employer, job-specific links from a confirmed career page.
export function inspectCareerPage({ html, url }, website) {
  const visible = html.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const pageHash = createHash('sha256').update(plain(visible)).digest('hex');
  const postings = structuredJobPostings(html);
  // An empty or JavaScript-only page cannot establish that previous jobs closed.
  const records = normalizeStructuredPostings(postings, url.href, website);
  const host = hostGroup(new URL(website).hostname);
  const hosts = new Set([host, ...['careers', 'career', 'jobs', 'job', 'work', 'recruiting', 'join'].map(p => p + '.' + host)]);
  const seen = new Set(records.map(job => job.application_url));
  for (const link of discoveryLinks(visible, url)) {
    const href = officialUrl(link.url.href, url, hosts);
    const title = plain(link.label);
    if (!href || href === url.href || seen.has(href) || title.length < 6 || title.length > 160) continue;
    if (!/\/(?:jobs?|positions?|vacancies|openings?|careers?|opportunities)\/[^/]+/i.test(link.url.pathname)) continue;
    if (/^(?:apply|view|explore|search|all|see)\b|\b(?:programmes?|programs|opportunities|openings|internships|job alerts?)\b/i.test(title)) continue;
    if (!/\b(?:engineer|engineering|developer|analyst|design|designer|associate|operations|marketing|finance|data|research|sales|product|software|hr|technical|trainee|accounting|business|legal|support)\b/i.test(title)) continue;
    const role = classifyEarlyCareerRole({title});
    if (!role) continue;
    seen.add(href);
    records.push({
      external_job_id: createHash('sha256').update(href).digest('hex').slice(0, 24),
      title, application_url: href, job_type: role, status: 'active',
      location_text: /\bIndia\b/i.test(title) ? 'India' : null,
    });
  }
  return { pageHash, records: records.length || postings.some(job => job.title && officialUrl(job.url || job['@id'], url, hosts)) ? records : null };
}
