import {SaxesParser} from 'saxes';
import {setTimeout as wait} from 'node:timers/promises';
import {classifyEarlyCareerRole} from '../shared/early-career.js';

const BOARD_ID = /^[a-z0-9_][a-z0-9_.-]{0,199}$/i;
const SUBDOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const USER_AGENT = 'InternRadar/1.0';
const MAX_RESPONSE_BYTES = 24 * 1024 * 1024;
const MAX_PAGES = 100;
const PAGE_SIZE = 100;
const ATS_HOSTS = new Map([
  ['boards.greenhouse.io', 'greenhouse'],
  ['boards.eu.greenhouse.io', 'greenhouse'],
  ['job-boards.greenhouse.io', 'greenhouse'],
  ['boards-api.greenhouse.io', 'greenhouse'],
  ['job-boards.eu.greenhouse.io', 'greenhouse'],
  ['boards-api.eu.greenhouse.io', 'greenhouse'],
  ['jobs.lever.co', 'lever'],
  ['jobs.eu.lever.co', 'lever'],
  ['api.lever.co', 'lever'],
  ['api.eu.lever.co', 'lever'],
  ['jobs.ashbyhq.com', 'ashby'],
  ['api.ashbyhq.com', 'ashby'],
  ['careers.smartrecruiters.com', 'smartrecruiters'],
  ['jobs.smartrecruiters.com', 'smartrecruiters'],
  ['api.smartrecruiters.com', 'smartrecruiters'],
  ['apply.workable.com', 'workable']
]);

export const SUPPORTED_PROVIDERS = Object.freeze([
  'greenhouse', 'lever', 'ashby', 'smartrecruiters', 'recruitee', 'workable', 'custom'
]);

export const MIN_POLL_INTERVAL = Object.freeze({
  greenhouse: 15, lever: 15, ashby: 15, smartrecruiters: 60,
  recruitee: 15, workable: 15, custom: 60
});

export function parseCareerHttps(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port && value.length <= 2000) {
      return url;
    }
  } catch {
    // Malformed or missing URL.
  }
  return null;
}

function segments(url) {
  return url.pathname.split('/').filter(Boolean);
}

function tenantAt(host, suffix) {
  if (!host.endsWith('.' + suffix)) return null;
  const tenant = host.slice(0, -suffix.length - 1);
  return SUBDOMAIN.test(tenant) && !['www', 'api', 'help', 'docs', 'support', 'apply'].includes(tenant)
    ? tenant
    : null;
}

export function identifyCareerProvider(value) {
  const host = parseCareerHttps(value)?.hostname;
  if (!host) return null;
  if (ATS_HOSTS.has(host)) return ATS_HOSTS.get(host);
  if (tenantAt(host, 'recruitee.com')) return 'recruitee';
  if (!['resources.workable.com', 'jobs.workable.com'].includes(host) && tenantAt(host, 'workable.com')) return 'workable';
  if (host.endsWith('.myworkdayjobs.com') || host.endsWith('.myworkdaysite.com')) return 'workday';
  if (host.endsWith('.icims.com')) return 'icims';
  if (host.endsWith('.successfactors.com') || host.endsWith('.successfactors.eu') ||
      host.endsWith('.jobs2web.com') || host.endsWith('.career5.com')) return 'successfactors';
  return null;
}

export function identifyCareerBoard(value) {
  const url = parseCareerHttps(value);
  const provider = identifyCareerProvider(value);
  if (!url || !SUPPORTED_PROVIDERS.includes(provider)) return null;
  const path = segments(url);
  let boardId;
  let careerUrl;

  switch (provider) {
    case 'greenhouse': {
      const api = url.hostname.startsWith('boards-api.');
      const embedded = path[0] === 'embed';
      boardId = api ? path[2] : embedded ? url.searchParams.get('for') : path[0];
      const eu = url.hostname.includes('.eu.');
      careerUrl = `https://${eu ? 'job-boards.eu.greenhouse.io' : api ? 'job-boards.greenhouse.io' : url.hostname}/${boardId}`;
      break;
    }
    case 'lever': {
      const api = url.hostname.startsWith('api.');
      boardId = api ? path[2] : path[0];
      careerUrl = `https://jobs${url.hostname.includes('.eu.') ? '.eu' : ''}.lever.co/${boardId}`;
      break;
    }
    case 'ashby':
      boardId = url.hostname === 'api.ashbyhq.com' ? path[2] : path[0];
      careerUrl = `https://jobs.ashbyhq.com/${boardId}`;
      break;
    case 'smartrecruiters':
      boardId = url.hostname === 'api.smartrecruiters.com' ? path[2] : path[0];
      if (['oneclick-ui', 'oneclick', 'job'].includes(boardId)) return null;
      careerUrl = `https://careers.smartrecruiters.com/${boardId}`;
      break;
    case 'recruitee':
      boardId = tenantAt(url.hostname, 'recruitee.com');
      careerUrl = `https://${boardId}.recruitee.com/`;
      break;
    case 'workable':
      boardId = tenantAt(url.hostname, 'workable.com') || path[0];
      if (['j', 'job', 'jobs', 'api', 'resources', 'careers'].includes(boardId)) return null;
      careerUrl = `https://apply.workable.com/${boardId}/`;
      break;
    default:
      return null;
  }

  return typeof boardId === 'string' && BOARD_ID.test(boardId) && boardId.toLowerCase() !== 'internal'
    ? {provider, boardId, careerUrl}
    : null;
}

function sameBoard(actual, expected) {
  return typeof actual === 'string' && typeof expected === 'string' && actual.toLowerCase() === expected.toLowerCase();
}

function rootWebsiteHost(value) {
  const url = parseCareerHttps(value);
  return url ? url.hostname.toLowerCase().replace(/^www\./, '') : null;
}

export function officialApplicationURL(source, value) {
  const url = parseCareerHttps(value);
  if (!url) return null;
  const path = segments(url);
  const [first, second, third] = path;
  const {provider, board_id: board, career_url: career, company_website: website} = source;
  const host = url.hostname.toLowerCase();
  const careerHost = parseCareerHttps(career)?.hostname?.toLowerCase();
  const websiteHost = rootWebsiteHost(website);
  const pathMatchesBoard = sameBoard(first, board);
  let official = false;

  switch (provider) {
    case 'greenhouse':
      official = (['boards.greenhouse.io', 'boards.eu.greenhouse.io', 'job-boards.greenhouse.io', 'job-boards.eu.greenhouse.io'].includes(host) &&
        pathMatchesBoard && second === 'jobs' && Boolean(third)) ||
        (Boolean(websiteHost) && (host === websiteHost || host.endsWith(`.${websiteHost}`)) &&
          /^\d+$/.test(url.searchParams.get('gh_jid') || ''));
      break;
    case 'lever':
      official = ['jobs.lever.co', 'jobs.eu.lever.co'].includes(host) &&
        host === careerHost && pathMatchesBoard && Boolean(second);
      break;
    case 'ashby':
      official = host === 'jobs.ashbyhq.com' && pathMatchesBoard && Boolean(second);
      break;
    case 'smartrecruiters':
      official = ['jobs.smartrecruiters.com', 'careers.smartrecruiters.com'].includes(host) &&
        ((pathMatchesBoard && Boolean(second)) ||
          (first === 'oneclick-ui' && second === 'company' && sameBoard(third, board) &&
            path[3] === 'publication' && Boolean(path[4])));
      break;
    case 'recruitee':
      official = (host === careerHost || (websiteHost && (host === websiteHost || host.endsWith('.' + websiteHost)))) && first === 'o' && Boolean(second);
      break;
    case 'workable':
      official = (host === 'apply.workable.com' &&
        ((pathMatchesBoard && second === 'j' && Boolean(third)) || (first === 'j' && Boolean(second)))) ||
        (sameBoard(tenantAt(host, 'workable.com'), board) && first === 'jobs' && Boolean(second));
      break;
    case 'custom': {
      const careerUrl = parseCareerHttps(career);
      official = url.origin === careerUrl?.origin && Boolean(first) &&
        url.pathname + url.search !== careerUrl.pathname + careerUrl.search;
      break;
    }
  }

  return official ? url.href : null;
}

const nextRequestAt = new Map();

async function pace(host, signal) {
  // Recheck the actual start time after every wait. A busy event loop or a
  // new 429 must not release previously queued requests in a burst.
  while (true) {
    signal.throwIfAborted();
    const now = Date.now();
    const delay = (nextRequestAt.get(host) || 0) - now;
    if (delay <= 0) {
      nextRequestAt.set(host, now + 250);
      return;
    }
    await wait(Math.min(delay, 60_000), undefined, {signal});
  }
}

function feedError(response) {
  const error = new Error(`Career feed returned HTTP ${response.status}.`);
  error.status = response.status;
  const retryAfter = response.headers.get('retry-after');
  if (retryAfter) {
    const seconds = Number(retryAfter);
    error.retryAfterMs = Number.isFinite(seconds)
      ? Math.max(0, seconds * 1000)
      : Math.max(0, Date.parse(retryAfter) - Date.now());
  }
  if (response.status === 429 && !(error.retryAfterMs > 0)) error.retryAfterMs = 60_000;
  return error;
}

async function bodyText(response) {
  if (Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw new Error('Career feed exceeds the supported response size.');
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error('Career feed exceeds the supported response size.');
      }
      text += decoder.decode(value, {stream:true});
    }
  } finally {
    reader.releaseLock();
  }
}

const NOT_MODIFIED = Symbol('unchanged job feed');

function createFeedReader(fetcher, signal, requestTimeoutMs = 12_000, validator) {
  return async function read(value, {redirectHosts, xml = false, guardedFetch} = {}) {
    let url = new URL(value);
    for (let redirects = 0; redirects <= 2; redirects++) {
      signal.throwIfAborted();
      const headers = {Accept:xml ? 'application/xml, text/xml' : 'application/json', 'User-Agent':USER_AGENT};
      const previous = validator?.previous;
      if (previous?.url === url.href) headers['If-None-Match'] = previous.etag;
      const request = guardedFetch || fetcher || fetch;
      const paced = !fetcher && !guardedFetch;
      let response;
      for (let attempt = 0; ; attempt++) {
        if (paced) await pace(url.host, signal);
        const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(requestTimeoutMs)]);
        try {
          response = await request(url.href, {signal:requestSignal, headers, redirect:'manual'});
          break;
        } catch (error) {
          // A server can close a pooled connection as the next GET starts.
          // Retry only that transport failure, never an HTTP response.
          const code = error.cause?.code;
          if (paced && !attempt && ['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET'].includes(code)) continue;
          if (code && error.message === 'fetch failed') throw new Error('Career feed request failed: ' + code, {cause:error.cause});
          throw error;
        }
      }
      if (response.status === 304 && headers['If-None-Match']) {
        const etag = response.headers.get('etag');
        if (etag && etag !== previous.etag) throw new Error('Career feed returned a conflicting validator.');
        throw NOT_MODIFIED;
      }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        const next = location ? parseCareerHttps(new URL(location, url).href) : null;
        await response.body?.cancel();
        if (!next || !redirectHosts?.has(next.host)) {
          throw new Error('Career feed redirected outside its approved hosts.');
        }
        url = next;
        continue;
      }
      if (!response.ok) {
        const error = feedError(response);
        if (paced && response.status === 429) {
          nextRequestAt.set(url.host, Math.max(nextRequestAt.get(url.host) || 0, Date.now() + error.retryAfterMs));
        }
        await response.body?.cancel();
        throw error;
      }
      if (validator && response.status === 200 && !/\bno-store\b/i.test(response.headers.get('cache-control') || '')) {
        validator.etag = response.headers.get('etag');
        validator.url = url.href;
      }
      const body = await bodyText(response);
      return xml ? parseRecruiteeFeed(body) : JSON.parse(body);
    }
    throw new Error('Career feed returned too many redirects.');
  };
}

// Only read public metadata for a recognized provider and a directory-supplied
// board. SmartRecruiters returns empty pages even for unknown identifiers.
export async function readBoardEmployer(source, {signal, fetcher} = {}) {
  const board = identifyCareerBoard(source.careerUrl);
  if (!board || board.provider !== source.provider || board.boardId !== source.boardId) return null;
  const timeout = AbortSignal.timeout(6000);
  const read = createFeedReader(fetcher, signal ? AbortSignal.any([signal, timeout]) : timeout);
  const id = encodeURIComponent(board.boardId);
  if (board.provider === 'smartrecruiters') {
    const page = await read(`https://api.smartrecruiters.com/v1/companies/${id}/postings?country=in&limit=1&offset=0`);
    const row = page?.content?.[0];
    if (!row?.id || !sameBoard(row.company?.identifier, board.boardId) ||
        !/^(in|ind|india)$/i.test(row.location?.country || '')) return null;
    return row.company.name;
  }
  if (board.provider === 'greenhouse' && !new URL(board.careerUrl).hostname.includes('.eu.')) {
    const data = await read(`https://boards-api.greenhouse.io/v1/boards/${id}`);
    return data?.name || null;
  }
  return null;
}

function completeList(list, expected, provider) {
  if (!Array.isArray(list) || (expected != null &&
      (!Number.isSafeInteger(expected) || expected !== list.length))) {
    throw new Error(`${provider} returned an incomplete or invalid jobs feed.`);
  }
  return list;
}

async function readLever(source, read) {
  const host = new URL(source.career_url).hostname === 'jobs.eu.lever.co' ? 'api.eu.lever.co' : 'api.lever.co';
  const listings = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = `https://${host}/v0/postings/${encodeURIComponent(source.board_id)}?mode=json&skip=${listings.length}&limit=${PAGE_SIZE}`;
    const batch = completeList(await read(url), null, 'Lever');
    if (batch.length > PAGE_SIZE) throw new Error('Lever returned an invalid page size.');
    listings.push(...batch);
    if (batch.length < PAGE_SIZE) return listings;
  }
  throw new Error('Lever listing pagination exceeded the supported limit.');
}

// Always read the entire live India index first. Reuse a detail only while
// that exact employer, posting, published advert and release are still listed.
// This lets subsequent polls progress beyond the first 20 detail requests.
const smartDetails = new WeakMap();

function smartDetailCache(request, source, now) {
  if (!smartDetails.has(request)) smartDetails.set(request, new Map());
  const cache = smartDetails.get(request);
  function key(row) {
    if (!row.jobAdId || !row.releasedDate) return null;
    return JSON.stringify([source.board_id, row.id ?? row.uuid, row.jobAdId, row.releasedDate,
      row.name, row.visibility, row.location, row.typeOfEmployment, row.experienceLevel]);
  }
  return {
    get(row) {
      const id = key(row);
      const entry = cache.get(id);
      if (!entry) return null;
      if (entry.expires <= now) {
        cache.delete(id);
        return null;
      }
      return { ...row, ...entry.data };
    },
    put(row, detail) {
      const id = key(row);
      if (!id || ![detail.postingUrl, detail.applyUrl].some(url => officialApplicationURL(source, url))) return;
      const sections = detail.jobAd?.sections;
      const data = {postingUrl:detail.postingUrl, applyUrl:detail.applyUrl,
        jobAd:{sections:{jobDescription:sections?.jobDescription, qualifications:sections?.qualifications,
          additionalInformation:sections?.additionalInformation}}};
      if (Buffer.byteLength(JSON.stringify(data)) > 32000) return;
      if (cache.size >= 2000) cache.delete(cache.keys().next().value);
      cache.set(id, {data, expires:now + 45 * 60_000});
    },
  };
}

async function readSmartRecruiters(source, read, _useMock, local) {
  const base = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(source.board_id)}/postings`;
  const listings = [];
  let expected;
  for (let page = 0; page < MAX_PAGES; page++) {
    const offset = listings.length;
    const result = await read(`${base}?limit=${PAGE_SIZE}&offset=${offset}${local?.indiaOnly ? '&country=in' : ''}`);
    const batch = completeList(result?.content, null, 'SmartRecruiters');
    expected ??= result.totalFound;
    if (!Number.isSafeInteger(expected) || expected !== result.totalFound ||
        result.offset !== offset || offset + batch.length > expected ||
        (!batch.length && offset < expected)) {
      throw new Error('SmartRecruiters changed its listing set during pagination.');
    }
    listings.push(...batch);
    if (listings.length === expected) break;
  }
  completeList(listings, expected, 'SmartRecruiters');
  const seen = new Set();
  for (const listing of listings) {
    const id = String(listing?.id ?? listing?.uuid ?? '');
    if (!BOARD_ID.test(id) || seen.has(id)) {
      throw new Error('SmartRecruiters returned an invalid or overlapping listing page.');
    }
    seen.add(id);
  }

  // The public listing API does not always include the description or official apply link.
  // Use published detail records from the same board, with a per-request and overall timeout.
  let selected = listings;
  if (local) {
    // Download the whole index, but bound the number of follow-up requests.
    // Large boards can otherwise require thousands of detail calls per poll.
    // Only a matching detail record may generate an opening.
    const ready = [];
    const likely = [];
    const entryLevel = [];
    const others = [];
    for (const row of listings) {
      const cached = local.smartCache?.get(row);
      if (row.jobAd?.sections && (row.postingUrl || row.applyUrl)) ready.push(row);
      else if (cached) ready.push(cached);
      else if (classifyEarlyCareerRole({title:row.name}) ||
          /intern|graduate|apprentice/i.test(row.typeOfEmployment?.label || '') ||
          row.experienceLevel?.id === 'internship') likely.push(row);
      else if (row.experienceLevel?.id === 'entry_level') entryLevel.push(row);
      else others.push(row);
    }
    const count = 20;
    function sample(rows, n) {
      if (rows.length <= n) return rows;
      const start = (Math.floor(Date.now() / 60_000) * n) % rows.length;
      return Array.from({length:n}, (_, i) => rows[(start + i) % rows.length]);
    }
    const priority = sample(likely, count);
    const entry = sample(entryLevel, count - priority.length);
    selected = [...ready, ...priority, ...entry, ...sample(others, count - priority.length - entry.length)];
    local.partial = selected.length < listings.length;
  }
  const details = [];
  for (const listing of selected) {
    if (listing.jobAd?.sections && (listing.postingUrl || listing.applyUrl)) {
      details.push(listing);
    } else {
      const id = listing.id ?? listing.uuid;
      let detail;
      try {
        detail = await read(`${base}/${encodeURIComponent(id)}`);
      } catch (error) {
        // A posting can close between the live index and its detail request.
        // Preserve the rest of the board without treating this as a closure.
        if (!local || ![404, 410].includes(error.status)) throw error;
        local.partial = true;
        continue;
      }
      if (!detail || String(detail.id ?? detail.uuid) !== String(id)) {
        throw new Error('SmartRecruiters returned a detail record for the wrong listing.');
      }
      if ((detail.company?.identifier && !sameBoard(detail.company.identifier, source.board_id)) ||
          (detail.jobAdId && listing.jobAdId && detail.jobAdId !== listing.jobAdId)) {
        throw new Error('SmartRecruiters returned a different employer or advert.');
      }
      local?.smartCache?.put(listing, detail);
      details.push({...listing, ...detail});
    }
  }
  if (listings.length && !details.length) throw new Error('No SmartRecruiters job details could be confirmed.');
  return details;
}

function parseRecruiteeFeed(body) {
  const parser = new SaxesParser();
  const stack = [];
  const offers = [];
  let root;
  let offersDepth;
  let sawOffers = false;
  let offerDepth;
  let offer;
  let field;
  let fieldDepth;
  let text = '';
  parser.on('doctype', () => { throw new Error('Recruitee XML must not contain a document type declaration.'); });
  parser.on('opentag', ({name}) => {
    stack.push(name);
    if (stack.length > 32) throw new Error('Recruitee XML nesting exceeds the supported limit.');
    if (stack.length === 1) root = name;
    if (name === 'offers' && (stack.length === 1 || (root === 'hash' && stack.length === 2))) {
      offersDepth = stack.length;
      sawOffers = true;
    }
    if (name === 'offer' && offersDepth && stack.length === offersDepth + 1) {
      offer = Object.create(null);
      offerDepth = stack.length;
    }
    if (offer && stack.length === offerDepth + 1) {
      field = name.replaceAll('-', '_');
      fieldDepth = stack.length;
      text = '';
    }
  });
  const append = (value) => { if (field) text += value; };
  parser.on('text', append);
  parser.on('cdata', append);
  parser.on('closetag', ({name}) => {
    if (offer && field && stack.length === fieldDepth) {
      offer[field] = text.trim();
      field = null;
    }
    if (name === 'offer' && offer && stack.length === offerDepth) {
      offers.push(offer);
      offer = null;
    }
    if (name === 'offers' && stack.length === offersDepth) offersDepth = null;
    stack.pop();
  });
  parser.write(body).close();
  if (!sawOffers) throw new Error('Recruitee did not return its published offers XML feed.');
  return offers;
}

function plainLocation(value) {
  if (!value || typeof value !== 'object') return value;
  if (value.address) return plainLocation(value.address);
  return {
    text:value.location_str || value.fullLocation || value.location || value.name,
    city:value.city || value.addressLocality,
    state:value.region || value.state || value.addressRegion || value.state_code,
    country:value.country || value.country_name || value.country_code || value.countryCode || value.addressCountry
  };
}

function mapGreenhouse(raw) {
  return {
    id:raw.id, title:raw.title, urls:[typeof raw.absolute_url === 'string'
      ? raw.absolute_url.replace(/^http:\/\//i, 'https://') : raw.absolute_url], description:raw.content,
    locations:[plainLocation(raw.location), ...(raw.offices || []).map(plainLocation)],
    posted:raw.first_published, updated:raw.updated_at, hidden:raw.internal_job_id === null
  };
}

function mapLever(raw) {
  return {
    id:raw.id, title:raw.text, urls:[raw.applyUrl, raw.hostedUrl],
    description:[raw.descriptionPlain || raw.description, ...(raw.lists || []).map((entry) => entry.content),
      raw.additionalPlain || raw.additional].filter(Boolean).join('\n\n'),
    locations:[{text:raw.categories?.location, country:raw.country}, ...(raw.categories?.allLocations || [])],
    employment:raw.categories?.commitment, workMode:raw.workplaceType, posted:raw.createdAt,
    salary:raw.salaryDescriptionPlain || raw.salaryRange
  };
}

function mapAshby(raw) {
  return {
    id:raw.id ?? raw.jobId ?? raw.jobUrl, title:raw.title, urls:[raw.applyUrl, raw.jobUrl],
    description:raw.descriptionPlain || raw.descriptionHtml,
    locations:[{...plainLocation(raw.address), text:raw.location}, ...(raw.secondaryLocations || []).map(plainLocation)],
    employment:raw.employmentType, workMode:raw.workplaceType || (raw.isRemote ? 'remote' : null),
    posted:raw.publishedAt, deadline:raw.applicationDeadline,
    salary:raw.compensation?.compensationTierSummary, hidden:raw.isListed === false
  };
}

function mapSmartRecruiters(raw) {
  const sections = raw.jobAd?.sections || {};
  return {
    id:raw.id ?? raw.uuid, title:raw.name, urls:[raw.applyUrl, raw.postingUrl],
    description:['jobDescription', 'qualifications', 'additionalInformation']
      .map((field) => sections[field]?.text).filter(Boolean).join('\n\n'),
    locations:[plainLocation(raw.location)],
    employment:raw.experienceLevel?.id === 'internship' ? 'Internship' : raw.typeOfEmployment?.label,
    level:raw.experienceLevel?.label,
    workMode:raw.location?.hybrid ? 'hybrid' : raw.location?.remote ? 'remote' : null,
    posted:raw.releasedDate, hidden:raw.visibility != null && raw.visibility !== 'PUBLIC'
  };
}

function mapRecruitee(raw) {
  return {
    id:raw.id, title:raw.title, urls:[raw.careers_apply_url, raw.careers_url, raw.url],
    description:[raw.description, raw.requirements].filter(Boolean).join('\n\n'),
    locations:[{text:raw.location, city:raw.city, state:raw.state_code, country:raw.country_code || raw.country}],
    employment:raw.employment_type_code || raw.employment_type,
    workMode:raw.workplace_type || (raw.hybrid === 'true' ? 'hybrid' : raw.remote === 'true' ? 'remote' :
      raw.on_site === 'true' ? 'onsite' : null),
    posted:raw.published_at || raw.created_at, updated:raw.updated_at,
    hidden:raw.status != null && raw.status !== 'published'
  };
}

function mapWorkable(raw) {
  return {
    id:raw.shortcode ?? raw.id, title:raw.title, urls:[raw.application_url, raw.shortlink, raw.url],
    description:[raw.description, raw.requirements, raw.benefits].filter(Boolean).join('\n\n'),
    locations:[plainLocation(raw.location || {city:raw.city, state:raw.state, country:raw.country}),
      ...(raw.locations || []).map(plainLocation)],
    employment:raw.employment_type || raw.employment_type_code,
    workMode:raw.location?.workplace_type || raw.workplace_type ||
      ((raw.location?.telecommuting || raw.telecommuting) ? 'remote' : null),
    posted:raw.published_at || raw.published_on || raw.created_at, updated:raw.updated_at,
    level:raw.experience, salary:raw.salary
  };
}

function mapCustom(raw) {
  return {
    id:raw.id, title:raw.title, urls:[raw.application_url], description:raw.description,
    locations:[{text:raw.location, city:raw.city, state:raw.state, country:raw.country},
      ...(Array.isArray(raw.locations) ? raw.locations.map(plainLocation) : [])],
    employment:raw.employment_type, level:raw.experience_level, workMode:raw.work_mode,
    posted:raw.posted_at, updated:raw.updated_at, deadline:raw.application_deadline,
    salary:raw.salary, hidden:raw.status === 'closed' || raw.status === 'expired'
  };
}

const adapters = {
  greenhouse: {
    async load(source, read) {
      const eu = new URL(source.career_url).hostname.includes('.eu.');
      const path = '/v1/boards/' + encodeURIComponent(source.board_id) + '/jobs?content=true';
      let payload;
      try {
        payload = await read('https://boards-api' + (eu ? '.eu' : '') + '.greenhouse.io' + path);
      } catch (error) {
        // EU-hosted job links can still use Greenhouse's global public API.
        if (!eu || !['ENOTFOUND', 'EAI_AGAIN'].includes(error.cause?.code)) throw error;
        payload = await read('https://boards-api.greenhouse.io' + path);
      }
      return completeList(payload?.jobs, payload?.meta?.total, 'Greenhouse');
    },
    map:mapGreenhouse
  },
  lever: {load:readLever, map:mapLever},
  ashby: {
    async load(source, read) {
      const data = await read(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(source.board_id)}?includeCompensation=true`);
      return completeList(data?.jobs, null, 'Ashby');
    },
    map:mapAshby
  },
  smartrecruiters: {load:readSmartRecruiters, map:mapSmartRecruiters},
  recruitee: {
    load(source, read) {
      const host = new URL(source.career_url).hostname;
      return read(`https://${host}/api/offers.xml`, {xml:true, redirectHosts:new Set([host])});
    },
    map:mapRecruitee
  },
  workable: {
    async load(source, read) {
      const payload = await read(`https://www.workable.com/api/accounts/${encodeURIComponent(source.board_id)}?details=true`, {
        redirectHosts:new Set(['www.workable.com', 'apply.workable.com'])
      });
      return completeList(payload?.jobs, null, 'Workable');
    },
    map:mapWorkable
  },
  custom: {
    async load(source, read, useMock) {
      const feed = parseCareerHttps(source.feed_url);
      const career = parseCareerHttps(source.career_url);
      if (!feed || feed.origin !== career?.origin || !source.feed_authorized) {
        throw new Error('The employer-approved feed must use the same HTTPS origin as the career page.');
      }
      const guardedFetch = useMock ? undefined :
        async (url, options) => {
          const {fetchRobotsAllowed} = await import('./company-network.js');
          return fetchRobotsAllowed(url, {...options, allowedHosts:new Set([feed.host])});
        };
      const payload = await read(feed.href, {guardedFetch, redirectHosts:new Set([feed.host])});
      if (payload?.complete !== true) throw new Error('Custom feeds must declare a complete jobs snapshot.');
      return completeList(payload.jobs, null, 'Custom');
    },
    map:mapCustom
  }
};

export async function collectPublicListings(source, options = {}, local) {
  if (!Object.hasOwn(adapters, source.provider)) {
    throw new Error('This source has no authorized public jobs connector.');
  }
  if (source.provider !== 'custom') {
    const board = identifyCareerBoard(source.career_url);
    if (!board || board.provider !== source.provider || !sameBoard(board.boardId, source.board_id)) {
      throw new Error('The career URL must match the selected ATS provider and board ID.');
    }
  }
  const adapter = adapters[source.provider];
  const signal = options.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(240_000)])
    : AbortSignal.timeout(240_000);
  const list = await adapter.load(
    source,
    createFeedReader(options.fetcher, signal, options.requestTimeoutMs || 12_000, local?.validator),
    Boolean(options.fetcher),
    local
  );
  if (list.length > MAX_PAGES * PAGE_SIZE) throw new Error('Career feed exceeds the supported listing count.');
  return list.map((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Career feed contains an invalid listing.');
    return adapter.map(raw);
  });
}

// Revalidation only applies to single-request boards. A 304 for one page of
// a paginated feed cannot establish that the remainder is unchanged.
const snapshots = new WeakMap();
const MAX_CACHE_BYTES = 32 * 1024 * 1024;

export async function collectLocalListings(source, options, normalize) {
  const local = { indiaOnly: options.indiaOnly };
  if (source.provider === 'smartrecruiters' && options.indiaOnly) {
    local.smartCache = smartDetailCache(options.fetcher || fetch, source, options.now ? Date.parse(options.now) : Date.now());
  }
  if (!['greenhouse', 'ashby'].includes(source.provider)) {
    const records = normalize(await collectPublicListings(source, options, local));
    if (local.partial) records.partial = true;
    return records;
  }
  const request = options.fetcher || fetch;
  if (!snapshots.has(request)) snapshots.set(request, {entries:new Map(), bytes:0});
  const cache = snapshots.get(request);
  const key = JSON.stringify([source.provider, source.board_id, source.career_url, source.company_website, options.indiaOnly]);
  const previous = cache.entries.get(key);
  local.validator = {previous};
  let listings;
  try {
    listings = await collectPublicListings(source, options, local);
  } catch (error) {
    if (error !== NOT_MODIFIED || !previous) throw error;
    const records = JSON.parse(previous.json);
    const now = options.now ? Date.parse(options.now) : Date.now();
    for (const row of records) {
      if (row.application_deadline && Date.parse(row.application_deadline) <= now) row.status = 'expired';
    }
    if (previous.partial) records.partial = true;
    return records;
  }

  // Cache validated early-career jobs only. Never infer success from a cached
  // snapshot on timeout, malformed response or a failed status.
  const normalized = normalize(listings);
  const records = normalized.filter(classifyEarlyCareerRole);
  if (normalized.partial) records.partial = true;
  function remove(id) {
    const entry = cache.entries.get(id);
    if (!entry) return;
    cache.bytes -= entry.bytes;
    cache.entries.delete(id);
  }
  remove(key);
  const {etag, url} = local.validator;
  if (etag && /^(?:W\/)?"[^"]{1,512}"$/.test(etag)) {
    const json = JSON.stringify(records);
    const bytes = Buffer.byteLength(json);
    if (bytes <= MAX_CACHE_BYTES) {
      while (cache.bytes + bytes > MAX_CACHE_BYTES || cache.entries.size >= 2048) {
        remove(cache.entries.keys().next().value);
      }
      cache.entries.set(key, {etag, url, json, bytes, partial:records.partial});
      cache.bytes += bytes;
    }
  }
  return records;
}
