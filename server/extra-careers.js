import { createHash } from 'node:crypto';
import { SaxesParser } from 'saxes';
import { cleanText } from '../shared/jobs.js';
import { discoveryLinks, noDiscovery } from './company-discovery.js';
import { fetchRobotsAllowed, parsePublicUrl } from './company-network.js';
import { indiaLocation } from './india.js';

const tenants = new Map([
  ['bamboohr.com', 'bamboohr'], ['breezy.hr', 'breezy'],
  ['jobs.personio.de', 'personio'], ['jobs.personio.com', 'personio'],
  ['teamtailor.com', 'teamtailor'], ['na.teamtailor.com', 'teamtailor'],
  ['applytojob.com', 'jazzhr'], ['hire.trakstar.com', 'trakstar'],
]);
const providers = new Set([...tenants.values(), 'jobvite']);
export const isExtraProvider = provider => providers.has(provider);

export function identifyExtraBoard(value) {
  let url;
  try { url = parsePublicUrl(value); } catch { return null; }
  const {hostname, pathname, origin} = url;
  if (hostname === 'jobs.jobvite.com') {
    const match = pathname.match(/^\/(?:careers\/)?([a-z0-9_-]{1,100})(?:\/(?:search|jobs?|job\/[a-z0-9_-]+))?\/?$/i);
    if (!match || /^(?:careers|search|jobs?|apply|login|api|support)$/i.test(match[1])) return null;
    return {provider:'jobvite', boardId:hostname + '/' + match[1], careerUrl:origin + '/' + match[1] + '/'};
  }
  const [slug, ...suffix] = hostname.split('.');
  const provider = tenants.get(suffix.join('.'));
  if (!provider || /^(?:www|api|jobs|careers|app|help|support|login|internal|na|docs)$/.test(slug)) return null;
  const paths = {
    bamboohr: /^\/(?:jobs|careers(?:\/(?:list|\d+))?)?\/?$/,
    personio: /^\/(?:xml|job\/\d+)?\/?$/,
    teamtailor: /^\/(?:jobs(?:\/\d+-[^/]+)?)?\/?$/,
    jazzhr: /^\/(?:apply(?:\/(?:jobs|[a-z\d]{6,}\/[^/]+))?)?\/?$/i,
    breezy: /^\/(?:p\/[a-f\d]{8,}-[^/]+)?\/?$/i,
    trakstar: /^\/(?:jobs\/[a-z\d]{4,})?\/?$/i,
  };
  if (!paths[provider].test(pathname)) return null;
  const path = {bamboohr:'/careers', teamtailor:'/jobs'}[provider] || '/';
  return {provider, boardId:hostname, careerUrl:origin + path};
}

function record(url, title, location, description = '', employment = '') {
  const text = typeof title === 'string' ? cleanText(title).trim() : '';
  if (!text || text.length > 350) throw new Error('Missing or invalid job title.');
  return {
    external_job_id: createHash('sha256').update(url).digest('hex').slice(0, 24),
    title:text, location_text:location || null, description:cleanText(description).slice(0, 40_000),
    application_url:url, job_type:/\bintern(?:ship)?\b/i.test(employment) ? 'internship' : null, status:'active',
  };
}

function bambooJobs(body, base) {
  const data = JSON.parse(body);
  if (!Array.isArray(data?.result) || data.meta?.totalCount !== data.result.length) {
    throw new Error('BambooHR returned an incomplete jobs feed.');
  }
  const seen = new Set();
  return data.result.map(job => {
    const id = String(job.id);
    if (!/^\d+$/.test(id) || seen.has(id)) throw new Error('Invalid BambooHR job ID.');
    seen.add(id);
    const location = job.location || {};
    const country = job.atsLocation?.country || location.country;
    const parts = [location.city || job.atsLocation?.city, location.state || job.atsLocation?.state, country];
    const employment = [job.employmentStatusLabel, job.employmentType].filter(Boolean).join(' ');
    const row = record(base + '/' + id, job.jobOpeningName, parts.filter(Boolean).join(', '), '', employment);
    return {...row, country:country || null, work_mode:job.isRemote ? 'remote' : 'unknown'};
  });
}

function personioJobs(body, base) {
  const parser = new SaxesParser();
  const stack = [];
  const jobs = [];
  let fields;
  parser.on('doctype', () => { throw new Error('Personio feed cannot include a document type.'); });
  parser.on('opentag', ({name}) => {
    stack.push(name);
    if (stack[0] !== 'workzag-jobs' || stack.length > 32) throw new Error('Invalid Personio feed.');
    if (stack.length === 2) {
      if (name !== 'position') throw new Error('Invalid Personio position.');
      fields = Object.create(null);
    }
  });
  function append(text) {
    if (stack.length === 3) fields[stack[2]] = (fields[stack[2]] || '') + text;
  }
  parser.on('text', append);
  parser.on('cdata', append);
  parser.on('closetag', () => {
    if (stack.length === 2) {
      const id = fields.id?.trim();
      if (!id || !/^\d+$/.test(id)) throw new Error('Invalid Personio job ID.');
      const url = new URL('job/' + id, base);
      if (fields.applyUrl && parsePublicUrl(fields.applyUrl.trim()).href.split('?')[0] !== url.href) {
        throw new Error('Personio application does not match its posting.');
      }
      jobs.push(record(url.href, fields.name, fields.office, fields.jobDescriptionCombined, fields.employmentType));
    }
    stack.pop();
  });
  parser.write(body).close();
  return jobs;
}

const paths = {
  personio: /^\/job\/\d+\/?$/,
  teamtailor: /^\/jobs\/\d+-[^/]+\/?$/,
  jazzhr: /^\/apply\/[a-z0-9]{6,}\/[^/]+\/?$/i,
  breezy: /^\/p\/[a-f0-9]{8,}-[^/]+\/?$/i,
  trakstar: /^\/jobs\/[a-z0-9]{4,}\/?$/i,
  jobvite: /^\/(?:careers\/)?[a-z\d_-]+\/job\/[a-z\d_-]{5,}\/?$/i,
};

function htmlJobs(body, board) {
  const visible = body.replace(/<!--[\s\S]*?-->|<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const page = new URL(board.careerUrl);
  const jobs = new Map();
  for (const match of visible.matchAll(/<a\b[^>]{0,2000}>[\s\S]{0,4500}?<\/a\s*>/gi)) {
    const [link] = discoveryLinks(match[0], page);
    if (!link || !link.label || /^(?:apply(?: now)?|view job|learn more|read more)$/i.test(link.label)) continue;
    const {url} = link;
    if (url.origin !== page.origin || !paths[board.provider].test(url.pathname) ||
        identifyExtraBoard(url.href)?.boardId !== board.boardId) continue;
    const target = url.origin + url.pathname;
    if (jobs.has(target)) continue;
    // Only use metadata inside this listing, never location text from another row.
    const after = visible.slice(match.index + match[0].length, match.index + match[0].length + 1400)
      .split(/<a\b|<\/tr>|<\/li>/i)[0];
    const context = match[0] + after;
    const location = context.match(/<(?:td|li|span|div)\b[^>]*class=["'][^"']*\b(?:location|locations|jv-job-list-location|js-job-list-opening-location)\b[^"']*["'][^>]*>([\s\S]*?)(?:<\/(?:td|li|span|div)>|$)/i)?.[1] ||
      context.match(/fa-map-marker[^>]*><\/i>\s*([^<]+)/i)?.[1] ||
      (board.provider === 'teamtailor' && (after.match(/<span title="([^"]+)">Multiple locations/i)?.[1]?.replace(/,\s*/g, ' · ') ||
        after.match(/&middot;<\/span>\s*<span>([^<]+)<\/span>/i)?.[1])) || '';
    const suffix = link.label.match(/(?:\s+[–—-]\s+|\()([^()]+)\)?$/)?.[1];
    const titleLocation = suffix && /^(?:[a-z. ]+,\s*)?India$/i.test(suffix) && suffix;
    const row = record(target, link.label, cleanText(location || titleLocation || '').replace(/\s+/g, ' ').trim());
    jobs.set(target, row);
  }
  if (!jobs.size) throw new Error(board.provider + ' page had no verifiable listings.');
  return [...jobs.values()];
}

// Only the assigned employer tenant may return listings. Treat the result
// as partial, since public index pages can omit pagination or filtered jobs.
export async function readExtraBoard(company, options = {}) {
  const board = identifyExtraBoard(company.careersUrl || company.careerUrl);
  if (!board || board.boardId !== company.boardId || board.provider !== company.provider) {
    throw new Error('Employer and board URL do not match.');
  }
  const timeout = AbortSignal.timeout(30_000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const fetchPage = options.fetchPage || fetchRobotsAllowed;
  const allowedHosts = new Set([new URL(board.careerUrl).hostname]);
  async function get(url, accept) {
    signal.throwIfAborted();
    const response = await fetchPage(url, {allowedHosts, signal, headers:{accept}});
    const destination = response.url || url;
    if (identifyExtraBoard(destination)?.boardId !== board.boardId ||
        (accept !== 'text/html' && destination !== url)) throw new Error('Unexpected job board redirect.');
    if (!response.ok) {
      const error = new Error(board.provider + ' returned HTTP ' + response.status + '.');
      error.status = response.status;
      const retry = response.headers.get('retry-after');
      const ms = /^\d+$/.test(retry) ? 1000 * Number(retry) : Date.parse(retry) - Date.now();
      if (Number.isFinite(ms) && ms > 0) error.retryAfterMs = ms;
      throw error;
    }
    const body = await response.text();
    signal.throwIfAborted();
    if (noDiscovery(response, body)) throw new Error('Job board disallows indexing.');
    return body;
  }
  const base = board.careerUrl;
  const scoped = jobs => options.indiaOnly ? jobs.filter(indiaLocation) : jobs;
  if (board.provider === 'bamboohr') return scoped(bambooJobs(await get(base + '/list', 'application/json'), base));
  if (board.provider === 'personio') {
    try { return scoped(personioJobs(await get(base + 'xml', 'application/xml, text/xml'), base)); }
    catch (error) { if (error.status !== 404) throw error; }
  }
  return scoped(htmlJobs(await get(base, 'text/html'), board));
}
