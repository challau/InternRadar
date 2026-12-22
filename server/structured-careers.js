import { indiaLocation } from './india.js';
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

function postingLocation(job) {
  const remote = job.jobLocationType === 'TELECOMMUTE';
  // For remote jobs the employer can specify eligible countries separately
  // from the address of the hiring office.
  const requirements = [job.applicantLocationRequirements].flat().filter(Boolean);
  const places = remote && requirements.length ? requirements : [job.jobLocation].flat().filter(Boolean);
  const labels = places.map(place => {
    if (typeof place === 'string') return plain(place);
    const address = place.address || place;
    const country = typeof address.addressCountry === 'string' ? address.addressCountry : address.addressCountry?.name;
    return [address.addressLocality, address.addressRegion, country].filter(Boolean).join(', ') || plain(place.name);
  }).filter(Boolean).map(label => label.replace(/^(?:IN|IND)$/, 'India'));
  const text = labels.join(' / ');
  return text || (remote ? 'Remote' : null);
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
    const location = postingLocation(job);
    seen.add(url);
    records.push({
      external_job_id: createHash('sha256').update(url).digest('hex').slice(0, 24),
      title, description, application_url: url, application_deadline: deadline,
      posted_at: date(job.datePosted), location_text: location,
      work_mode: job.jobLocationType === 'TELECOMMUTE' ? 'remote' : 'unknown',
      job_type: type, employment_type: type, status: 'active',
    });
  }
  return records;
}

export async function readStructuredCareers(company, options = {}) {
  if (!company.careersUrl) return null;
  // A curated careers site may have its own domain. Only trust its recorded
  // host for this page, never an arbitrary saved redirect.
  const official = company.officialPage && new URL(company.officialPage);
  const website = official && official.origin === new URL(company.careersUrl).origin
    ? official.origin : company.website;
  if (!website) return null;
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

// Require a job detail path and a matching title or a requisition ID. Category
// navigation and location filters on a landing page are not job listings.
const titleWord = /\b(?:engineer|developer|programmer|analyst|designer|artist|animator|architect|technician|associate|specialist|consultant|coordinator|manager|director|scientist|researcher|accountant|administrator|trainee|apprentice|recruiter|lead|tester|writer|producer|executive|officer)\b/i;
const earlyCareerArea = /\b(?:engineering|design|operations|marketing|finance|data|research|sales|product|software|hr|technical|accounting|business|legal|support)\b/i;

function jobDetailKey(link, title) {
  const { hostname, pathname, searchParams } = link;
  if (!title || title.length < 6 || title.length > 160 ||
      /^(?:apply|view|explore|search|all|see|join|our|meet|find|how to|read)\b|\b(?:programmes?|programs|opportunities|openings|internships|job alerts?|stories|teams|blogs?|departments?|vacancies|careers?|categories|jobs|interviews?|news|events?)\b/i.test(title)) return null;
  if (!titleWord.test(title) && !(earlyCareerArea.test(title) && classifyEarlyCareerRole({ title }))) return null;
  if (/\/(?:job-details?|job)\/?$/i.test(pathname)) {
    const id = searchParams.get('jobid') || searchParams.get('jobId') || searchParams.get('job_id');
    if (id && /^[a-z\d_-]{3,128}$/i.test(id) && /\d{3}/.test(id)) return pathname + ':' + id;
  }
  const match = pathname.match(/\/(?:jobs?|positions?|vacancies|openings?|careers?|opportunities|wpr_job_listing)\/([^/]+)\/?$/i) ||
    (/^[a-z\d-]+\.applytojob\.com$/i.test(hostname) && pathname.match(/^\/apply\/[a-z\d]{6,}\/([^/]+)\/?$/i));
  if (!match) return null;
  const slug = match[1].toLowerCase().replace(/\.(?:aspx|html?)$/, '');
  if (/^(?:[a-z]{0,4}[-_]?)?\d+(?:[-_][\w-]+)?$/i.test(slug) ||
      /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(slug)) return pathname;
  const terms = slug.split(/[-_]+/);
  const words = title.toLowerCase().split(/[^a-z\d]+/).filter(word => word.length >= 3);
  if (new Set(words.filter(word => terms.includes(word))).size >= 2) return pathname;
  return null;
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
  const listingKeys = new Set();
  for (const link of discoveryLinks(visible, url)) {
    const href = officialUrl(link.url.href, url, hosts);
    const title = plain(link.label);
    if (!href || href === url.href || seen.has(href)) continue;
    const key = jobDetailKey(link.url, title);
    if (!key || listingKeys.has(key)) continue;
    listingKeys.add(key);
    const role = classifyEarlyCareerRole({title});
    if (!role) continue;
    seen.add(href);
    records.push({
      external_job_id: createHash('sha256').update(href).digest('hex').slice(0, 24),
      title, application_url: href, job_type: role, status: 'active',
      location_text: title.split(/\s+(?:[·|–—-]|at|in)\s+|[()]|\s*,\s*/i).slice(1)
        .map(part => part.replace(/[›»→]+$/, '').trim())
        .find(part => indiaLocation({location:part})) || (/\bIndia\b/i.test(title) ? 'India' : null),
    });
  }
  // Checking a real index can legitimately yield zero matching openings.
  // The monitor reconciles these as partial observations, never closures.
  const hasJobs = records.length > 0 || listingKeys.size >= 2 ||
    postings.some(job => job.title && officialUrl(job.url || job['@id'], url, hosts));
  return { pageHash, records: hasJobs ? records : null };
}
