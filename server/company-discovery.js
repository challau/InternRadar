import { randomUUID } from 'node:crypto';
import { fetchRobotsAllowed, parsePublicUrl, PublicFetchError } from './company-network.js';
import { identifyCareerBoard, identifyCareerProvider } from './ats-connectors.js';
import { validateSourceInput } from './verified-monitor.js';
import { databaseError, httpError } from './http.js';

const discoveryColumns = 'id,search_name,company_id,status,website,careers_url,detected_provider,message,created_at,updated_at,priority';
const bulkPriority = 10;
const COMPANY_COLUMNS = 'id,name,website,country,official_domain,official_verified_at,careers_url';
const nonEmployerDomains = ['wikipedia.org', 'linkedin.com', 'indeed.com', 'glassdoor.com',
  'crunchbase.com', 'facebook.com', 'instagram.com', 'youtube.com', 'x.com', 'twitter.com',
  'ziprecruiter.com', 'naukri.com', 'jobstreet.com', 'wellfound.com', 'monster.com'];
const careerPath = /(?:^|[/._-])(?:careers?|jobs?|jobsearch|vacancies|open-positions|open-roles|recruitment|employment|work-with-us|join-us|join-our-team|karriere|karriera|carriere|emploi|empleos|trabaja-con-nosotros|vagas|vacatures|stellenangebote|recruit|saiyo)(?:$|[/._-])/i;
const careerNavigation = /\b(?:careers?|jobs?|open (?:positions?|roles?)|job openings?|view vacancies|we.re hiring|karriere|offres d.emploi|join (?:us|our team)|work (?:with|for) us)\b/i;
const jobIndexPath = /\/(?:jobs(?:\/(?:results|search))?|vacancies|vacancy-search-results|(?:all|open|current)-(?:jobs|roles|positions|careers)|(?:current-|job-)?openings|job-?search|search-jobs|job-listings?)(?:\.(?:aspx|html?))?\/?$/i;
const jobIndexLabel = /^(?:(?:view|see|search|find|explore|browse|show|discover|check out) (?:for )?)?(?:(?:all|our|current|open|available|latest) ){0,3}(?:jobs|vacancies|openings|positions|roles|job openings|job listings)(?:\s*\(\d+\))?[\s→›»!>]*$/i;
const familiarSiteAliases = ['', 'www.', 'careers.', 'career.', 'jobs.', 'job.', 'work.', 'recruiting.', 'join.'];
const missedCareerPaths = new Map();
const careerPathDelay = 6 * 60 * 60_000;

function discoveryError(message, status) {
  return httpError(status, message);
}

export function normalizeCompanyName(value) {
  if (typeof value !== 'string' || value.length > 160) throw discoveryError('Enter a valid company name.', 400);
  const name = value.normalize('NFKC').replace(/\s+/g, ' ').trim();
  const key = name.toLowerCase();
  if (name.length < 2 || name.length > 120 || !/[\p{L}\p{N}]/u.test(name) ||
      !/^[\p{L}\p{M}\p{N}\s.'’&+(),/_-]+$/u.test(name)) {
    throw discoveryError('Enter a company name between 2 and 120 characters.', 400);
  }
  return { name, key };
}

export function exactILike(value) {
  return value.replace(/[\\%_]/g, '\\$&');
}

export function companyId(value) {
  const id = typeof value === 'string' || Number.isSafeInteger(value) ? String(value) : '';
  if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) {
    throw discoveryError('Invalid company identifier.', 400);
  }
  return id;
}

export function storedCompanyWebsite(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try { return parsePublicUrl(value.trim()).href; }
  catch { return null; }
}

export async function loadDirectoryCompany(client, id) {
  const { data, error } = await client.from('companies').select(COMPANY_COLUMNS).eq('id', id).maybeSingle();
  if (error) throw databaseError(error, 'Could not load the company directory.');
  return data;
}

export async function exactCompanyMatch(client, name) {
  const { data, error } = await client.from('companies').select(COMPANY_COLUMNS)
    .ilike('name', exactILike(name)).order('id').limit(2);
  if (error) throw databaseError(error, 'Could not search the company directory.');
  return data?.length === 1 ? data[0] : null;
}

function companyRoot(hostname) {
  return hostname.replace(/^(?:www|careers?|jobs?|work|recruiting|join)\./, '');
}

function directoryHttps(value) {
  if (typeof value !== 'string') return null;
  const url = value.trim();
  if (/^http:\/\//i.test(url)) return `https://${url.slice(7)}`;
  if (/^(?:[a-z\d-]+\.)+[a-z\d-]+(?:\/[^\s]*)?$/i.test(url)) return `https://${url}`;
  return url;
}

function companySite(value, blockedDomains = []) {
  const safe = storedCompanyWebsite(value);
  if (!safe) return null;
  const url = new URL(safe);
  if (identifyCareerProvider(url.href)) return null;
  const blocked = [...nonEmployerDomains, ...blockedDomains].some((domain) =>
    url.hostname === domain || url.hostname.endsWith(`.${domain}`));
  return blocked ? null : url;
}

const htmlEntities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decodeHtml = (text) => text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (full, entity) => {
  if (entity.startsWith('#')) {
    const value = entity[1].toLowerCase() === 'x' ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff)
      ? String.fromCodePoint(value) : full;
  }
  return htmlEntities[entity.toLowerCase()] || full;
});
const textContent = (text) => decodeHtml(text.replace(/<[^>]*>/g, ' ')).trim();

function normalizedBrand(value) {
  return String(value).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    .replace(/(?: (?:inc|incorporated|llc|llp|(?:private ?|pvt ?)?(?:ltd|limited)|corp|corporation|plc|gmbh|pvt|co|ag))+$/, '');
}

// An abbreviation is only a domain hint. The page must still identify the full employer.
function employerName(name) {
  const match = name.match(/^(.+?)\s*\(([A-Z]{3,8})\)$/);
  const expanded = normalizedBrand(match?.[1] || name);
  const initials = expanded.split(' ').map(word => word[0]).join('');
  if (match && initials === match[2].toLowerCase()) return { brand: expanded, initials };
  return { brand: normalizedBrand(name) };
}

export function localWebsiteCandidates(name, company = {}) {
  const { brand, initials } = employerName(name);
  const label = brand.replace(/ /g, '');
  if (!/^[a-z0-9]{3,63}$/.test(label)) return [];
  const india = company.indiaWatchlist || /^(?:IN|India)$/i.test(company.country || '');
  const suffixes = india ? ['in', 'com', 'co.in', 'io'] : ['com', 'io', 'in'];
  const hosts = suffixes.map(suffix => label + '.' + suffix);
  if (initials) hosts.unshift(initials + '.com');
  if (brand.endsWith(' technologies')) hosts.unshift(label.slice(0, -12) + '.com');
  if (/ (?:ai|games|studio)$/.test(brand)) hosts.unshift(brand.replace(/ (\w+)$/, '.$1').replace(/ /g, ''));
  // Unconfirmed pages reset failureCount. Vary their candidates across rechecks too.
  const minute = Math.floor(Date.parse(company.lastCheckedAt) / 60_000);
  const turn = company.failureCount || (Number.isFinite(minute) ? minute : 0);
  const offset = turn % hosts.length;
  return [...hosts.slice(offset), ...hosts.slice(0, offset)].map(host => 'https://' + host);
}

function organizationNames(html) {
  const names = new Set();
  const visit = (value, depth = 0) => {
    if (!value || typeof value !== 'object' || depth > 8) return;
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 100)) visit(item, depth + 1);
      return;
    }
    const types = Array.isArray(value['@type']) ? value['@type'] : [value['@type']];
    if (types.some((type) => /(?:^|\/)(?:Organization|Corporation|LocalBusiness)$/i.test(type))) {
      if (typeof value.name === 'string') names.add(value.name);
      if (typeof value.legalName === 'string') names.add(value.legalName);
      if (typeof value.alternateName === 'string') names.add(value.alternateName);
    }
    visit(value['@graph'], depth + 1);
    visit(value.publisher, depth + 1);
  };
  for (const match of html.matchAll(/<script\b([^>]{0,1500})>([\s\S]*?)<\/script\s*>/gi)) {
    if (!/\bapplication\/ld\+json\b/i.test(match[1]) || match[2].length > 180_000) continue;
    try { visit(JSON.parse(match[2])); } catch { /* Skip malformed metadata. */ }
  }
  return names;
}

export function provesCompanyIdentity(name, website, html, fromDirectory = false) {
  const { brand } = employerName(name);
  if (!brand) return false;
  const compactBrand = brand.replace(/\s+/g, '');
  const root = companyRoot(website.hostname);
  const domainLabel = root.split('.')[0].replace(/-/g, '');
  const rawTitle = textContent(html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1] || '');
  const title = normalizedBrand(rawTitle);
  const labels = [...organizationNames(html)];
  if (fromDirectory) {
    if (labels.some(candidate => normalizedBrand(candidate) === brand)) return true;
    if (` ${title} `.includes(` ${brand} `)) return true;
    if (compactBrand.length < 4 || domainLabel !== compactBrand) return false;
  } else {
    const exactDomain = domainLabel === compactBrand && /^[^.]+\.(?:[a-z]{2,}|co\.[a-z]{2})$/.test(root);
    if (!exactDomain && !localWebsiteCandidates(name).includes('https://' + root)) return false;
  }
  for (const [tag] of html.matchAll(/<meta\b[^>]{0,1000}>/gi)) {
    if (!/\bproperty\s*=\s*["']og:site_name["']/i.test(tag)) continue;
    labels.push(decodeHtml(tag.match(/\bcontent\s*=\s*["']([^"']+)/i)?.[1] || ''));
  }
  // A guessed host needs an exact brand, never a substring or a shared prefix.
  const matches = label => employerName(label).brand.replace(/ /g, '') === compactBrand;
  if (!fromDirectory) {
    if (labels.length) return labels.some(matches);
    return rawTitle.split(/\s+[-–—|:]\s+|[|:]/).some(matches);
  }
  return [title, ...labels].some(label => matches(label) || normalizedBrand(label).split(' ').includes(compactBrand));
}

function addUrl(links, page, value, label) {
  if (typeof value !== 'string') return;
  try {
    const url = parsePublicUrl(new URL(decodeHtml(value.trim()), page));
    // A listing card often repeats its title link in a generic call to action.
    // Keep the descriptive text instead of replacing it with “Read more”.
    const previous = links.get(url.href);
    if (previous?.label && (!label || /^(?:read more|learn more|apply(?: now)?|view(?: job| details)?|see details|full details|more)[\s→›»!>]*$/i.test(label))) return;
    links.set(url.href, { url, label });
  } catch { /* Unsupported links are not fetched. */ }
}

export function discoveryLinks(html, page) {
  const links = new Map();
  const content = html.replace(/<!--[\s\S]*?-->/g, '');
  for (const anchor of content.matchAll(/<a\b([^>]{0,2400})>([\s\S]{0,2000}?)<\/a\s*>/gi)) {
    const href = anchor[1].match(/(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
    if (href) {
      const heading = anchor[2].match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]\s*>/i)?.[1];
      addUrl(links, page, href[1] ?? href[2] ?? href[3], textContent(heading || anchor[2]).replace(/\s+/g, ' '));
    }
    if (links.size >= 600) break;
  }
  for (const embed of content.matchAll(/<(?:iframe|script)\b[^>]{0,1800}\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi)) {
    const source = embed[1] ?? embed[2] ?? embed[3];
    if (identifyCareerProvider(source)) addUrl(links, page, source, 'Careers');
    if (links.size >= 650) break;
  }
  // Public board widgets often keep their endpoint in serialized page data.
  // Never execute the script or follow arbitrary URLs from it.
  const data = content.replace(/\\(?:u002[fF]|\/)/g, '/').replace(/\\u0026/g, '&');
  for (const [raw] of data.matchAll(/https:\/\/(?:boards-api(?:\.eu)?\.greenhouse\.io\/v1\/boards|(?:job-)?boards(?:\.eu)?\.greenhouse\.io|api(?:\.eu)?\.lever\.co\/v0\/postings|jobs(?:\.eu)?\.lever\.co|api\.ashbyhq\.com\/posting-api\/job-board|jobs\.ashbyhq\.com)\/[^"'<>\s\\]{1,500}/gi)) {
    if (links.size >= 675) break;
    const board = identifyCareerBoard(decodeHtml(raw));
    if (board && !links.has(board.careerUrl)) addUrl(links, page, board.careerUrl, 'Embedded board');
  }
  return [...links.values()];
}

function careerRelated(url, label = '') {
  return careerNavigation.test(label) || careerPath.test(url.pathname) || /^(?:careers?|jobs?|recruiting)\./i.test(url.hostname) || url.hostname.endsWith('.jobs');
}

// Prefer an employer's explicit India destination. A navigation preference
// does not establish a job's location, which must come from the listing.
function indiaDestination({ url, label = '' }) {
  return /\bindia\b/i.test(label) || /\/(?:india|en-in|in)(?:\/|$)/i.test(url.pathname) ||
    /[?&](?:location|country|countrycode)=(?:india|in|ind)(?:&|$)/i.test(url.search);
}

// Read static navigation values without running scripts. Restrict these hints
// to first-party, query-free paths and require an actual careers page below.
function navigationHint(site, allowedHosts) {
  const data = site.html.replace(/<!--[\s\S]*?-->/g, '').replace(/\\(?:u002[fF]|\/)/g, '/').replace(/\\["]/g, '"');
  const routes = /(?:["'](?:href|url|path|to|link)["']\s*:|\b(?:data-(?:href|url)|routerlink|location\.href)\s*=)\s*["']((?:https:\/\/|\/)[^"'<>\s\\?#]{1,320})["']/gi;
  for (const [, value] of data.matchAll(routes)) {
    if (!/\/(?:careers?|jobs|join-us|join-our-team|work-with-us|open-positions|open-roles|vacancies)(?:\.(?:aspx|html?))?\/?$/i.test(value)) continue;
    try {
      const url = parsePublicUrl(new URL(value, site.url));
      if (allowedHosts.has(url.hostname) && url.href !== site.url.href && !url.search) return url;
    } catch { /* Ignore malformed navigation entries. */ }
  }
  return null;
}

// An explicit careers link to an employer's hosted tenant is useful even
// when there is no connector. Do not fetch it or mark a job check successful.
function hostedPortal(links, name) {
  const brand = employerName(name).brand.replace(/ /g, '');
  if (brand.length < 3) return;
  for (const { url, label } of links) {
    if (!careerNavigation.test(label) && !jobIndexLabel.test(label)) continue;
    const tenant = url.hostname.match(/^([a-z\d-]+)\.(?:bamboohr\.com|applytojob\.com|breezy\.hr|jobs\.personio\.(?:de|com)|freshteam\.com|teamtailor\.com|zohorecruit\.(?:com|in)|darwinbox\.(?:com|in)|keka\.com)$/i)?.[1]
      || (/^(?:careers\.kula\.ai|jobs\.jobvite\.com|careers\.recruitee\.com)$/.test(url.hostname) && url.pathname.split('/')[1]);
    if (tenant && tenant.toLowerCase().replace(/-/g, '') === brand) return {url, provider: 'custom'};
  }
}

function isCareerDestination(page, site) {
  if (page.url.href === site.url.href || page.html === site.html || !careerRelated(page.url)) return false;
  const heading = [...page.html.matchAll(/<(title|h1|h2)\b[^>]{0,500}>([\s\S]{1,500}?)<\/\1\s*>/gi)]
    .slice(0, 12).map(match => textContent(match[2])).join(' ');
  return careerNavigation.test(heading) && !/\b(?:404|not found|unavailable|access denied|error|career advice)\b/i.test(heading);
}

export function noDiscovery(response, html) {
  const blocked = (directive) => /(?:^|[\s,:;])(?:noindex|none)(?=$|[\s,;])/i.test(directive);
  if (blocked(response.headers.get('x-robots-tag') || '')) return true;
  for (const meta of html.matchAll(/<meta\b[^>]{0,1000}>/gi)) {
    if (!/\bname\s*=\s*["']?(?:robots|internradarbot)(?:["'\s/>])/i.test(meta[0])) continue;
    const content = meta[0].match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (content && blocked(content[1] ?? content[2] ?? content[3])) return true;
  }
  return false;
}

async function htmlPage(url, options) {
  const response = await (options.fetchPage || fetchRobotsAllowed)(url.href, {
    signal: options.signal, allowedHosts: options.allowedHosts, onExternalRedirect: options.onExternalRedirect, headers: { accept: 'text/html' }
  });
  if (response.status === 429 || response.status >= 500) {
    const error = new PublicFetchError('The company website is temporarily unavailable (HTTP ' + response.status + ').', 'RATE_LIMITED');
    const retry = response.headers.get('retry-after');
    const wait = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
    if (Number.isFinite(wait) && wait > 0) error.retryAfterMs = wait;
    throw error;
  }
  if (!response.ok || !/(?:text\/html|application\/xhtml\+xml)/i.test(response.headers.get('content-type') || '')) return null;
  const html = await response.text();
  if (noDiscovery(response, html)) return null;
  return { html, url: new URL(response.url || url) };
}

export async function searchOfficialSite(name, { apiKey = process.env.BRAVE_SEARCH_API_KEY, signal, fetcher = fetch } = {}) {
  if (!apiKey) return null;
  const url = new URL('https://api.search.brave.com/res/v1/web/search');
  url.search = new URLSearchParams({ q: `"${name.replaceAll('"', '')}" official company careers`, count: '8', safesearch: 'strict' });
  const response = await fetcher(url, {
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000),
    headers: { accept: 'application/json', 'x-subscription-token': apiKey }
  });
  if (response.status === 401 || response.status === 403) {
    throw new PublicFetchError('The discovery search provider needs a valid server API key.', 'DISCOVERY_NOT_CONFIGURED');
  }
  if (!response.ok) throw new PublicFetchError('The discovery search provider is temporarily unavailable.', 'SEARCH_UNAVAILABLE');
  const payload = await response.json();
  return Array.isArray(payload?.web?.results) ? payload.web.results.slice(0, 8).map(({ url: result }) => result) : [];
}

// Reuse a previously linked careers page for unchanged content only. Stagger
// hourly homepage verification by employer to avoid a top-of-hour surge.
async function recheckCareerPage(company, home, options) {
  if (!options.includeCareerPage || !options.scorePage || !company.pageHash ||
      company.provider || company.structuredCareers || !company.careersUrl ||
      company.status !== 'careers_portal') return null;
  const saved = storedCompanyWebsite(company.careersUrl);
  if (!saved || saved === home.href || !options.allowedHosts.has(new URL(saved).hostname)) return null;
  const offset = (Number.parseInt(company.pageHash.slice(0, 8), 16) || 0) % 3_600_000;
  const hour = time => Math.floor((time + offset) / 3_600_000);
  if (hour(Date.parse(company.lastCheckedAt)) !== hour(Date.now())) return null;
  let page;
  try {
    page = await htmlPage(new URL(saved), options);
  } catch (error) {
    // A redirect can lead to a new hosted board. Re-establish the link via
    // the homepage. Never retry throttled or blocked requests in this pass.
    if (error.code === 'INVALID_DESTINATION') return null;
    if (error.code !== 'ROBOTS_DISALLOWED') throw error;
  }
  const score = page ? options.scorePage(page, home.origin) : 0;
  const unchanged = page?.url.href === saved && page.inspection?.pageHash === company.pageHash;
  return { saved, page, score, unchanged };
}

export async function discoverOfficialSource(name, company, options = {}) {
  const blocked = options.blockedDomains || (process.env.DISCOVERY_BLOCKED_DOMAINS || '').toLowerCase().split(/[,\s]+/).filter(Boolean);
  const knownSite = companySite(directoryHttps(company?.website), blocked);
  const candidates = knownSite ? [knownSite.href] : await (options.search || searchOfficialSite)(name, options);
  if (!candidates) return { status: 'needs_review', message: 'Set the search provider key to discover companies without a directory website.' };
  const canRecover = knownSite && options.search && !company.provider && !company.careersUrl &&
    !company.lastSuccessfulAt && (company.status === 'checked' || company.lastError?.includes('ENOTFOUND'));
  const visited = new Set();
  let transientError;
  for (const candidate of candidates) {
    options.signal?.throwIfAborted();
    const input = companySite(candidate, blocked);
    if (!input || visited.size >= 3) continue;
    const root = companyRoot(input.hostname);
    if (visited.has(root)) continue;
    visited.add(root);
    const allowedHosts = new Set([input.hostname, ...familiarSiteAliases.map((prefix) => `${prefix}${root}`)]);
    const home = new URL(input.origin);
    // A failed DNS lookup can mean only the www or bare form is available.
    // Retry the alternate form on a later cycle with the same identity and robots checks.
    const fromDirectory = input.href === knownSite?.href;
    if (fromDirectory && company.lastError?.includes('ENOTFOUND') && company.failureCount % 2 === 1 &&
        (input.hostname === root || input.hostname === 'www.' + root)) {
      home.hostname = input.hostname === root ? 'www.' + root : root;
    }
    try {
      const siteOptions = { ...options, allowedHosts };
      if (fromDirectory) {
        const prior = await recheckCareerPage(company, home, siteOptions);
        if (prior?.unchanged) {
          return { status: 'unsupported', website: home.origin, careers_url: prior.saved,
            detected_provider: 'custom', page: prior.page };
        }
        siteOptions.prior = prior;
      }
      const result = await examineCompanySite(name, home, input, fromDirectory, siteOptions);
      if (!result) continue;
      if (result.status !== 'unconfirmed') {
        if (!knownSite || fromDirectory) return result;
        if (result.source || result.page) return { ...result, recoveredWebsite: true };
        continue;
      }
    } catch (error) {
      options.signal?.throwIfAborted();
      if ((!knownSite || fromDirectory) && !['INVALID_DESTINATION', 'ROBOTS_DISALLOWED', 'UNUSABLE_RESPONSE'].includes(error.code)) {
        transientError = error;
      }
      if (error.code !== 'ENOTFOUND') continue;
    }
    // Only retry a different domain after a repeated failed lookup or a confirmed
    // identity mismatch. Never work around robots rules, noindex, or rate limits.
    if (fromDirectory && canRecover) {
      options.signal?.throwIfAborted();
      candidates.push(...(await options.search(name, options) || []));
    }
  }
  if (transientError) throw transientError;
  return { status: 'needs_review', message: 'The company’s official website could not be confirmed. An administrator can review and add an authorized career source.' };
}

export async function inspectOfficialPage(company, options) {
  const url = parsePublicUrl(company.officialPage);
  const board = identifyCareerBoard(url.href) || options.additionalBoard?.(url.href);
  if (board) return { status: 'verified', careers_url: board.careerUrl, source: board };
  const allowedHosts = new Set([url.hostname, ...familiarSiteAliases.map(prefix => prefix + companyRoot(url.hostname))]);
  const page = await htmlPage(url, { ...options, allowedHosts });
  if (!page) return null;
  const links = discoveryLinks(page.html, page.url);
  const source = links.filter(({label}) => label !== 'Embedded board')
    .map(({url}) => identifyCareerBoard(url.href) || options.additionalBoard?.(url.href)).find(Boolean);
  if (source) return { status: 'verified', careers_url: source.careerUrl, source };
  options.scorePage(page, page.url.origin);
  return { status: 'unsupported', careers_url: page.url.href, page };
}

async function examineCompanySite(name, home, searchResult, fromDirectory, options) {
  const site = await htmlPage(home, options);
  if (!site) return null;
  if (!provesCompanyIdentity(name, site.url, site.html, fromDirectory)) return { status: 'unconfirmed' };
  const website = site.url.origin;
  const links = discoveryLinks(site.html, site.url);
  if (options.includeCareerPage) links.sort((a, b) => Number(indiaDestination(b)) - Number(indiaDestination(a)));
  const findBoard = entries => entries.map(({url, label}) => {
    const board = identifyCareerBoard(url.href) || options.additionalBoard?.(url.href);
    if (!board || label !== 'Embedded board') return board;
    const compact = s => normalizedBrand(s).replace(/\s/g, '');
    return compact(name).length >= 4 && compact(name) === compact(board.boardId) ? board : null;
  }).find(Boolean);
  const source = findBoard(links);
  if (source) return { status: 'verified', website, careers_url: source.careerUrl, detected_provider: source.provider, source };

  const candidates = new Map();
  if (careerRelated(site.url)) candidates.set(site.url.href, site.url);
  if (careerRelated(searchResult)) candidates.set(searchResult.href, searchResult);
  for (const { url, label } of links) {
    if (options.allowedHosts.has(url.hostname) && careerRelated(url, label)) candidates.set(url.href, url);
  }
  let unsupported = links.map(({ url }) => ({ url, provider: identifyCareerProvider(url.href) })).find(({ provider }) => provider);
  let hint;
  if (options.includeCareerPage) {
    if (options.pageLead) {
      const lead = parsePublicUrl(options.pageLead);
      if (options.allowedHosts.has(lead.hostname) && !candidates.has(lead.href)) {
        hint = lead;
        candidates.set(lead.href, lead);
      }
    }
    unsupported ||= hostedPortal(links, name);
    if (!candidates.size && !unsupported) {
      hint = navigationHint(site, options.allowedHosts);
      if (!hint && (missedCareerPaths.get(website) || 0) <= Date.now()) {
        hint = new URL('/careers', website);
        missedCareerPaths.delete(website);
        missedCareerPaths.set(website, Date.now() + careerPathDelay);
        if (missedCareerPaths.size > 15_000) missedCareerPaths.delete(missedCareerPaths.keys().next().value);
      }
      if (hint) candidates.set(hint.href, hint);
    }
  }
  let careersPage;
  let careerContent;
  const priority = url => options.includeCareerPage && indiaDestination({url}) ? -1 : jobIndexPath.test(url.pathname) ? 0 :
    /(?:^|[./_-])(?:careers?|jobs?)(?:$|[./_-])/i.test(url.hostname + url.pathname) ? 1 : 2;
  const queue = [...candidates.values()].sort((a, b) => priority(a) - priority(b)).slice(0, 2);
  const visited = new Set();
  let bestScore = -1;
  let pageError;
  while (queue.length && visited.size < 3) {
    const url = queue.shift();
    if (visited.has(url.href)) continue;
    visited.add(url.href);
    let page;
    let redirectBoard;
    try {
      page = url.href === options.prior?.saved ? options.prior.page : url.href === site.url.href ? site : await htmlPage(url, {
        ...options, onExternalRedirect: destination => { redirectBoard = identifyCareerBoard(destination.href) || options.additionalBoard?.(destination.href); },
      });
    } catch (error) {
      if (error.code === 'INVALID_DESTINATION' && redirectBoard && (url !== hint ||
          normalizedBrand(name).replace(/ /g, '') === normalizedBrand(redirectBoard.boardId).replace(/ /g, ''))) {
        return { status: 'verified', website, careers_url: redirectBoard.careerUrl,
          detected_provider: redirectBoard.provider, source: redirectBoard };
      }
      if (error.code === 'RATE_LIMITED') throw error;
      if (['ROBOTS_DISALLOWED', 'INVALID_DESTINATION'].includes(error.code) || careerContent) continue;
      pageError ||= error;
      continue;
    }
    if (!page || (url === hint && !isCareerDestination(page, site))) continue;
    if (url === hint) missedCareerPaths.delete(website);
    const careerLinks = [{ url: page.url }, ...discoveryLinks(page.html, page.url)];
    if (options.includeCareerPage) careerLinks.sort((a, b) => Number(indiaDestination(b)) - Number(indiaDestination(a)));
    const board = findBoard(careerLinks);
    if (board) return { status: 'verified', website, careers_url: board.careerUrl, detected_provider: board.provider, source: board };
    const score = (page === options.prior?.page ? options.prior.score : options.scorePage?.(page, website)) ?? 0;
    if (score > bestScore) {
      careerContent = page;
      careersPage = page.url.href;
      bestScore = score;
    }
    // One additional index, even when the first careers link was a dead end.
    if (options.includeCareerPage && score === 0) {
      const possibleIndexes = careerLinks.filter(({url: next, label}) => options.allowedHosts.has(next.hostname) &&
        !visited.has(next.href) && next.href !== page.url.href && next.href !== site.url.href &&
        (jobIndexPath.test(next.pathname) || jobIndexLabel.test(label || '')));
      const index = possibleIndexes.find(indiaDestination) || possibleIndexes.find(({url}) => !url.search) || possibleIndexes[0];
      if (index) queue.unshift(index.url);
    }
    unsupported ||= careerLinks.map(({ url: link }) => ({ url: link, provider: identifyCareerProvider(link.href) })).find(({ provider }) => provider);
  }
  if (!careersPage && !unsupported && pageError) throw pageError;
  if (unsupported || careersPage) return {
    ...(options.includeCareerPage && careerContent ? { page: careerContent } : {}),
    status: 'unsupported', website, careers_url: careersPage || unsupported.url.href,
    detected_provider: unsupported?.provider || 'custom',
    message: 'Official career page found. An authorized public connector could not be verified.'
  };
  return { status: 'needs_review', website, message: 'Official website found. Its career source could not be verified automatically.' };
}

export async function enqueueCompanyDiscovery(client, input = {}) {
  const { name, key } = normalizeCompanyName(input.name);
  const company = input.companyId === undefined
    ? await exactCompanyMatch(client, name)
    : await loadDirectoryCompany(client, companyId(input.companyId));
  if (input.companyId !== undefined && !company) throw discoveryError('Company record was not found.', 404);
  if (company && normalizeCompanyName(company.name).key !== key) {
    throw discoveryError('The company name does not match the selected record.', 400);
  }
  const now = new Date().toISOString();
  const base = { search_name: company?.name || name, lookup_key: key, company_id: company?.id ?? null };
  const inserted = await client.from('company_discovery_requests').upsert(base, {
    onConflict: 'lookup_key', ignoreDuplicates: true
  }).select(discoveryColumns).maybeSingle();
  if (inserted.error) throw discoveryError('Could not queue company discovery. Check the database migrations.', 502);
  if (inserted.data) return inserted.data;
  const { data: existing, error } = await client.from('company_discovery_requests')
    .select(discoveryColumns).eq('lookup_key', key).maybeSingle();
  if (error || !existing) throw discoveryError('Could not read the company discovery request.', 502);
  const terminal = ['failed', 'needs_review', 'unsupported'].includes(existing.status);
  const promote = existing.priority <= bulkPriority;
  if (terminal && (promote || Date.now() - Date.parse(existing.updated_at) >= 86_400_000)) {
    const { data, error: retryError } = await client.from('company_discovery_requests')
      .update({ ...base, status: 'queued', priority: 100, attempts: 0, next_attempt_at: now, updated_at: now, message: null })
      .eq('id', existing.id).eq('updated_at', existing.updated_at).select(discoveryColumns).maybeSingle();
    if (retryError) throw discoveryError('Could not queue company discovery again.', 502);
    return data || existing;
  }
  if (promote && ['queued', 'running'].includes(existing.status)) {
    const { data, error: promoteError } = await client.from('company_discovery_requests')
      .update({ priority: 100, ...(existing.status === 'queued' ? { next_attempt_at: now } : {}), updated_at: now })
      .eq('id', existing.id).eq('updated_at', existing.updated_at).select(discoveryColumns).maybeSingle();
    if (promoteError) throw discoveryError('Could not prioritize company discovery.', 502);
    return data || existing;
  }
  return existing;
}

export async function readDiscovery(client, id) {
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) throw discoveryError('Invalid discovery request identifier.', 400);
  const { data, error } = await client.from('company_discovery_requests').select(discoveryColumns).eq('id', id).maybeSingle();
  if (error) throw discoveryError('Could not load discovery status.', 502);
  if (!data) throw discoveryError('Discovery request was not found.', 404);
  return data;
}

async function saveOfficialCompany(client, task, company, result, now) {
  if (!result.website) return company;
  const domain = companyRoot(new URL(result.website).hostname);
  const patch = {
    website: result.website, official_domain: domain, official_verified_at: now,
    ...(result.careers_url ? { careers_url: result.careers_url } : {})
  };
  const { data: owner, error: domainError } = await client.from('companies').select(COMPANY_COLUMNS)
    .eq('official_domain', domain).maybeSingle();
  if (domainError) throw new Error('Could not check the official company domain.');
  if (owner) {
    if ((!company || String(owner.id) !== String(company.id)) &&
        normalizedBrand(owner.name) !== normalizedBrand(task.search_name)) {
      throw new PublicFetchError('The official domain is already associated with a different directory company.', 'AMBIGUOUS_COMPANY');
    }
    company = owner;
  }
  const saved = company
    ? await client.from('companies').update(patch).eq('id', company.id).select(COMPANY_COLUMNS).single()
    : await client.from('companies').insert({ ...patch, name: task.search_name }).select(COMPANY_COLUMNS).single();
  if (saved.error) throw new Error('Could not save the verified company profile.');
  return saved.data;
}

export async function registerPendingSource(client, id, input, now = new Date().toISOString()) {
  const fields = validateSourceInput(input);
  const result = await client.from('company_sources').upsert({
    ...fields, company_id: id, is_verified: false, monitoring_enabled: true,
    connection_status: 'not_tested', next_sync_at: now
  }, { onConflict: 'provider,board_id', ignoreDuplicates: true }).select('*').maybeSingle();
  if (result.error) throw discoveryError('Could not register the career source.', 502);
  if (result.data) return result.data;
  const existing = await client.from('company_sources').select('*')
    .eq('provider', fields.provider).eq('board_id', fields.board_id).maybeSingle();
  if (existing.error || !existing.data) throw discoveryError('Could not confirm the career source.', 502);
  if (String(existing.data.company_id) !== String(id)) throw discoveryError('This career source belongs to a different company.', 409);
  return existing.data;
}

async function finishDiscovery(client, task, updates, now) {
  const { error } = await client.from('company_discovery_requests').update({
    ...updates, lease_token: null, lease_until: null, updated_at: now
  }).eq('id', task.id).eq('lease_token', task.lease_token);
  if (error) throw new Error('Could not persist discovery status.');
}

async function processDiscovery(client, task, options) {
  const now = options.now || new Date().toISOString();
  try {
    const company = task.company_id ? await loadDirectoryCompany(client, task.company_id) : await exactCompanyMatch(client, task.search_name);
    const signal = AbortSignal.timeout(45_000);
    const bulk = task.priority <= bulkPriority;
    const result = await discoverOfficialSource(task.search_name, company, {
      ...options, signal, ...(bulk ? { search: async () => [] } : {})
    });
    const official = await saveOfficialCompany(client, task, company, result, now);
    let message = result.message;
    if (result.source) {
      const source = await registerPendingSource(client, official.id, result.source, now);
      message = source.is_verified ? 'Official career source verified and synchronized.' : 'Official career source found. The first job synchronization is queued.';
    }
    await finishDiscovery(client, task, {
      company_id: official?.id ?? null,
      status: result.status, website: result.website || null, careers_url: result.careers_url || null,
      detected_provider: result.detected_provider || null, message: message || null
    }, now);
    return result.status;
  } catch (error) {
    const review = ['AMBIGUOUS_COMPANY', 'DISCOVERY_NOT_CONFIGURED'].includes(error.code) || error.status === 409;
    const next = new Date(Date.parse(now) + Math.min(60, 5 * 2 ** Math.max(0, task.attempts - 1)) * 60_000).toISOString();
    const status = review ? 'needs_review' : task.attempts >= 4 ? 'failed' : 'queued';
    await finishDiscovery(client, task, {
      status, next_attempt_at: next,
      message: review ? error.message : status === 'failed' ? 'Discovery failed after several attempts.' : 'Discovery was temporarily unavailable and will retry.'
    }, now);
    return status;
  }
}

export async function runCompanyDiscovery(client, options = {}) {
  if (!client) return [];
  const now = options.now || new Date().toISOString();
  const configuredBulkLimit = Number(options.bulkLimit ?? process.env.DISCOVERY_BULK_PER_TICK ?? 2);
  const bulkLimit = Number.isInteger(configuredBulkLimit) ? Math.max(0, Math.min(configuredBulkLimit, 8)) : 2;
  const due = () => client.from('company_discovery_requests').select('*')
    .or(`and(status.eq.queued,next_attempt_at.lte.${now}),and(status.eq.running,lease_until.lte.${now})`)
    .order('next_attempt_at').order('id');
  const [interactive, bulk] = await Promise.all([
    due().gt('priority', bulkPriority).limit(3),
    bulkLimit ? due().lte('priority', bulkPriority).limit(bulkLimit) : { data: [] }
  ]);
  if (interactive.error || bulk.error) throw new Error('Could not load queued company discovery requests.');
  const candidates = [...(interactive.data || []), ...(bulk.data || [])];
  return Promise.allSettled(candidates.map(async (candidate) => {
    const leaseToken = randomUUID();
    const { data: lease, error: claimError } = await client.from('company_discovery_requests')
      .update({ status: 'running', attempts: candidate.attempts + 1, lease_token: leaseToken,
        lease_until: new Date(Date.parse(now) + 90_000).toISOString(), updated_at: now })
      .eq('id', candidate.id).eq('status', candidate.status).eq('attempts', candidate.attempts)
      .select('*').maybeSingle();
    if (claimError) throw new Error('Could not claim a company discovery request.');
    return lease ? processDiscovery(client, lease, options) : 'already_claimed';
  }));
}
