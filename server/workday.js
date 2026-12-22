import { indiaLocation } from './india.js';
import { SaxesParser } from 'saxes';
import { classifyEarlyCareerRole } from '../shared/early-career.js';
import { noDiscovery } from './company-discovery.js';
import { fetchRobotsAllowed, parsePublicUrl } from './company-network.js';
import { normalizeStructuredPostings, structuredJobPostings } from './structured-careers.js';

const DETAIL_LIMIT = 12;
const tenantHost = /^[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com$/;
const locale = /^[a-z]{2}(?:-[A-Z]{2})?$/;

function workdayPath(value) {
  let url;
  try { url = parsePublicUrl(value); } catch { return null; }
  if (!tenantHost.test(url.hostname) || /%(?:2f|5c)/i.test(url.pathname)) return null;
  const parts = url.pathname.slice(1).replace(/\/$/, '').split('/');
  if (parts.length > 1 && locale.test(parts[0]) && parts[1] !== 'job') parts.shift();
  const site = parts.shift();
  if (!/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(site) ||
      /^(?:wday|internal|confidential|talentcommunity|job|login|api|en|[a-z]{2}-[a-z]{2})$/i.test(site)) return null;
  const careerUrl = url.origin + '/' + site;
  const board = { provider: 'workday', boardId: url.hostname + '/' + site, careerUrl };
  if (parts.length === 0 || (parts.length === 1 && parts[0] === 'jobs')) return { board };
  if (parts[0] !== 'job' || parts.length < 2 || parts.some(part => !part)) return null;
  return { board, url, slug: parts.at(-1) };
}

export function identifyWorkdayBoard(value) {
  return workdayPath(value)?.board ?? null;
}

function sitemapJobs(xml, board) {
  const parser = new SaxesParser();
  const stack = [];
  const jobs = new Map();
  let location = '';
  parser.on('doctype', () => { throw new Error('Workday sitemap contains a document type declaration.'); });
  parser.on('opentag', ({ name }) => {
    stack.push(name);
    if (stack.length > 16 || stack[0] !== 'urlset') throw new Error('Invalid Workday sitemap.');
    if (stack.length === 3 && name === 'loc') location = '';
  });
  const append = value => {
    if (stack.length === 3 && stack[2] === 'loc') location += value;
  };
  parser.on('text', append);
  parser.on('cdata', append);
  parser.on('closetag', () => {
    if (stack.length === 3 && stack[1] === 'url' && stack[2] === 'loc') {
      const job = workdayPath(location.trim());
      if (job?.slug && job.board.boardId === board.boardId) jobs.set(job.slug, job);
    }
    stack.pop();
  });
  parser.write(xml).close();
  if (!jobs.size) throw new Error('Workday sitemap has no verifiable jobs for this employer.');
  return [...jobs.values()];
}

function possibleEarlyCareer({ slug }) {
  const title = slug.replace(/_[^_]*$/, '').replace(/[-_]+/g, ' ').replace(/\bco op\b/i, 'co-op');
  return classifyEarlyCareerRole({ title }) || /\b(?:graduates?|students?|apprentices)\b/i.test(title);
}

function detailMatches(posting, job) {
  if (typeof posting.title !== 'string' || !posting.title.trim()) return false;
  const id = posting.identifier?.value ?? posting.identifier;
  const link = posting.url ?? posting['@id'];
  if (link) {
    if (typeof link !== 'string') return false;
    let path;
    try { path = workdayPath(new URL(link, job.url)); } catch { return false; }
    if (path?.board.boardId !== job.board.boardId || path.slug !== job.slug) return false;
  }
  // Workday often omits the URL in JSON-LD. The requisition ID in the
  // employer's own sitemap must then identify this exact JobPosting.
  if (id == null) return Boolean(link);
  // Republished listings sometimes have an extra numeric suffix.
  const suffix = job.slug.slice(job.slug.lastIndexOf('_') + 1);
  return job.slug.includes('_') && String(id).length > 0 &&
    (suffix === String(id) || suffix.replace(/-\d+$/, '') === String(id));
}

function requestError(response) {
  const error = new Error('Workday returned HTTP ' + response.status + '.');
  error.status = response.status;
  const retry = response.headers.get('retry-after');
  if (retry) {
    const delay = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
    if (Number.isFinite(delay) && delay > 0) error.retryAfterMs = delay;
  }
  if (response.status === 429) error.retryAfterMs ||= 60_000;
  return error;
}

// Workday sitemaps can contain only the newest jobs. Callers must always
// reconcile this sample with complete:false, even if every detail succeeded.
export async function readWorkday(company, options = {}) {
  const board = identifyWorkdayBoard(company.careersUrl || company.careerUrl);
  if (!board || board.boardId !== company.boardId) throw new Error('Workday career URL and board do not match.');
  const allowedHosts = new Set([new URL(board.careerUrl).hostname]);
  const fetchPage = options.fetchPage || fetchRobotsAllowed;
  const timeout = AbortSignal.timeout(60_000);
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
  const now = options.now ? new Date(options.now).getTime() : Date.now();
  async function get(url, accept) {
    signal.throwIfAborted();
    const response = await fetchPage(url, { allowedHosts, signal, headers: { accept } });
    if (!response.ok) throw requestError(response);
    const body = await response.text();
    signal.throwIfAborted();
    if (noDiscovery(response, body)) throw new Error('Workday indexing is restricted for this page.');
    return { body, destination: response.url || url };
  }

  const sitemap = board.careerUrl + '/siteMap.xml';
  const index = await get(sitemap, 'application/xml, text/xml');
  if (index.destination !== sitemap) throw new Error('Unexpected Workday sitemap redirect.');
  const jobs = sitemapJobs(index.body, board);
  const candidates = jobs.filter(possibleEarlyCareer);
  if (options.indiaOnly) {
    // Workday puts the primary location before the job slug. Prioritize India
    // while retaining multi-location and remote candidates for verification.
    const score = job => {
      const location = job.url.pathname.split('/job/').at(-1).split('/').slice(0, -1).join(' ').replace(/[-_]+/g, ' ');
      if (indiaLocation({location}) || /\b(?:IN|IND)\b/.test(location)) return 2;
      return /remote|multiple|locations/i.test(location) ? 1 : 0;
    };
    const relevant = candidates.filter(job => score(job) > 0);
    if (relevant.length) candidates.splice(0, candidates.length, ...relevant.sort((a, b) => score(b) - score(a)));
    else if (candidates.length) candidates.splice(1);
  }
  // Verify one actual posting even when no likely early-career slug appears.
  if (!candidates.length) candidates.push(jobs[0]);
  const count = Math.min(DETAIL_LIMIT, candidates.length);
  const start = candidates.length > count ? Math.floor(now / 3_600_000) * count % candidates.length : 0;
  const records = [];
  let confirmed = 0;
  for (let i = 0; i < count; i++) {
    const job = candidates[(start + i) % candidates.length];
    let detail;
    try { detail = await get(job.url.href, 'text/html'); }
    catch (error) {
      if (error.status === 404 || error.status === 410) continue;
      throw error;
    }
    const path = workdayPath(detail.destination);
    if (path?.board.boardId !== board.boardId || path.slug !== job.slug) continue;
    const postings = structuredJobPostings(detail.body).filter(posting => detailMatches(posting, job));
    if (postings.length !== 1) continue;
    confirmed++;
    const posting = { ...postings[0], url: job.url.href };
    records.push(...normalizeStructuredPostings([posting], job.url.href, board.careerUrl, now));
  }
  if (!confirmed) throw new Error('Workday job details could not be verified.');
  return records;
}
