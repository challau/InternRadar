import {createHash, randomUUID} from 'node:crypto';
import {cleanText, countriesFor} from '../shared/jobs.js';
import {
  collectPublicListings,
  identifyCareerBoard,
  MIN_POLL_INTERVAL,
  officialApplicationURL,
  parseCareerHttps,
  SUPPORTED_PROVIDERS
} from './ats-connectors.js';

const ALL_COUNTRIES = new Intl.DisplayNames(['en'], {type:'region', fallback:'none'});
const COUNTRY_ALIASES = new Map([
  ['uk', 'United Kingdom'], ['u.k.', 'United Kingdom'], ['united kingdom', 'United Kingdom'],
  ['usa', 'United States'], ['u.s.a.', 'United States'], ['u.s.', 'United States'],
  ['uae', 'United Arab Emirates'], ['south korea', 'South Korea']
]);
const COUNTRY_NAMES = new Map();
for (const a of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
  for (const b of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    const name = ALL_COUNTRIES.of(a + b);
    if (name && !['Unknown Region', 'Pseudo-Accents', 'Pseudo-Bidi', 'Outlying Oceania'].includes(name)) {
      COUNTRY_NAMES.set(name.toLowerCase(), name);
    }
  }
}

function textValue(value, limit) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  return cleanText(value).replaceAll('\0', '').trim().slice(0, limit) || null;
}

function validDate(value) {
  if (!value) return null;
  const date = typeof value === 'number' ? new Date(value) : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function validateSourceInput(input = {}) {
  const provider = typeof input.provider === 'string' ? input.provider.trim().toLowerCase() : '';
  if (!SUPPORTED_PROVIDERS.includes(provider)) {
    throw new Error('Choose a supported public ATS connector or employer-approved custom feed.');
  }
  const minimum = MIN_POLL_INTERVAL[provider];
  const interval = input.pollIntervalMinutes == null || input.pollIntervalMinutes === ''
    ? minimum
    : Number(input.pollIntervalMinutes);
  if (!Number.isInteger(interval) || interval < minimum || interval > 10080) {
    throw new Error(`Polling interval must be between ${minimum} minutes and 7 days for this connector.`);
  }
  const career = typeof input.careerUrl === 'string' ? parseCareerHttps(input.careerUrl.trim()) : null;
  if (!career) throw new Error('Enter the official HTTPS career-board URL.');

  if (provider === 'custom') {
    const feed = typeof input.feedUrl === 'string' ? parseCareerHttps(input.feedUrl.trim()) : null;
    if (!feed || feed.origin !== career.origin || input.feedAuthorized !== true ||
        feed.pathname === '/' || feed.hash || career.href === feed.href) {
      throw new Error('Confirm employer permission and provide a public feed URL on the same HTTPS origin as the career page.');
    }
    return {
      provider, board_id:hash(feed.href), career_url:career.href,
      feed_url:feed.href, feed_authorized:true, poll_interval_minutes:interval
    };
  }

  const identified = identifyCareerBoard(career.href);
  const boardId = typeof input.boardId === 'string' ? input.boardId.trim() : '';
  if (!identified || identified.provider !== provider || (boardId && boardId !== identified.boardId)) {
    throw new Error('The career URL must match the selected ATS provider and board ID.');
  }
  return {
    provider, board_id:identified.boardId, career_url:identified.careerUrl, poll_interval_minutes:interval
  };
}

function normalizeCountry(value) {
  if (typeof value !== 'string') return null;
  const country = value.trim();
  const lower = country.toLowerCase();
  if (COUNTRY_ALIASES.has(lower)) return COUNTRY_ALIASES.get(lower);
  if (COUNTRY_NAMES.has(lower)) return COUNTRY_NAMES.get(lower);
  if (/^[a-z]{2}$/i.test(country) && !/^(?:zz|xa|xb|qo)$/i.test(country)) {
    return ALL_COUNTRIES.of(country.toUpperCase()) || null;
  }
  return null;
}

function countriesInLocation(location) {
  if (!location) return [];
  const explicit = location.split(/[;\n|/]/).flatMap((part) => {
    const pieces = part.split(',').map((item) => item.trim());
    const last = pieces.at(-1);
    // Common state abbreviations are ambiguous unless a structured country was supplied.
    if (!last || /^(?:ca|in|de|wa|ny|il|pa|ma|co|or|mi|oh|ga)$/i.test(last)) return [];
    return normalizeCountry(last) || [];
  });
  return explicit.length ? explicit : countriesFor(location);
}

function locationFrom(locations, selectLocation) {
  const results = (locations || []).slice(0, selectLocation ? undefined : 35).map((location) => {
    const city = textValue(location?.city, 150);
    const state = textValue(location?.state, 150);
    const country = normalizeCountry(location?.country);
    const text = textValue(typeof location === 'string' ? location : location?.text, 400) ||
      [city, state, country].filter(Boolean).join(', ') || null;
    // Keep the country paired with its own office until the location filter
    // has run. A US primary office must not hide an Indian secondary office.
    if (selectLocation) {
      const selected = selectLocation({text, city, state, country:country || location?.country});
      return selected && {text:selected, city, state, countries:country ? [country] : countriesInLocation(selected)};
    }
    return {text, city, state, countries:country ? [country] : countriesInLocation(text)};
  }).filter(Boolean);
  const countries = [...new Set(results.flatMap((result) => result.countries))];
  const primary = results.find((result) => result.text);
  return {
    location_text:[...new Set(results.map((result) => result.text).filter(Boolean))].join(' · ').slice(0, 1600) || null,
    city:primary?.city || null,
    state:primary?.state || null,
    country:countries.length === 1 ? countries[0] : null,
    countries
  };
}

function slug(value) {
  return String(value || '').toLowerCase().replace(/[\s_-]+/g, '');
}

function employmentFor(value, title) {
  const type = slug(value);
  if (/internship|^intern$|^coop$/.test(type) || /\b(?:intern(?:ship)?|co-op)\b/i.test(title)) return 'internship';
  if (/apprentice/.test(type) || /\bapprentice(?:ship)?\b/i.test(title)) return 'apprenticeship';
  if (/graduate/.test(type) || /\b(?:graduate (?:program|scheme)|new grad(?:uate)?|graduate trainee)\b/i.test(title)) return 'graduate';
  if (/^(?:parttime|parttimepermanent)$/.test(type) || /\bpart[- ]time\b/i.test(title)) return 'part_time';
  if (/contract|temporary|freelanc/.test(type) || /\((?:fixed-term|contract)\)\s*$/i.test(title)) return 'contract';
  if (/fulltime|permanent|regular/.test(type) || /\bfull[- ]time\b/i.test(title)) return 'full_time';
  return null;
}

function experienceFrom(description) {
  const range = description.match(/\b(\d{1,2})\s*(?:-|–|—|to)\s*(\d{1,2})\s*(?:years?|yrs?)\s*(?:(?:of|in)\s+)?(?:\w+\s+){0,3}experience\b/i);
  if (range && Number(range[1]) <= Number(range[2])) {
    return {experience_min_years:Number(range[1]), experience_max_years:Number(range[2]), experience_text:range[0]};
  }
  const minimum = description.match(/\b(\d{1,2})\s*\+?\s*(?:years?|yrs?)\s*(?:(?:of|in)\s+)?(?:\w+\s+){0,3}experience\b/i);
  return {
    experience_min_years:minimum ? Number(minimum[1]) : null,
    experience_max_years:null,
    experience_text:minimum?.[0] || null
  };
}

function experienceLevel(value, title, employment, minimumYears) {
  const level = slug(value);
  if (employment === 'internship' || level === 'student') return 'student';
  if (employment === 'graduate' || /fresher|newgrad/.test(level) ||
      /\b(?:new grad(?:uate)?|fresher|graduate engineer)\b/i.test(title)) return 'fresher';
  if (/\b(?:senior|sr\.?|staff|principal|lead|director|head)\b/i.test(title)) return 'senior';
  if (/\b(?:junior|entry[- ]level)\b/i.test(title) || /^(?:entry|entrylevel|associate|junior)$/.test(level)) return 'entry';
  if (minimumYears != null) {
    if (minimumYears >= 5) return 'senior';
    if (minimumYears >= 2) return 'mid';
    return 'entry';
  }
  if (/^(?:mid|midlevel|midseniorlevel)$/.test(level)) return 'mid';
  if (/^(?:senior|seniorlevel|executive|director)$/.test(level)) return 'senior';
  return 'unknown';
}

function workMode(value, location, title) {
  const type = slug(value);
  if (type === 'hybrid') return 'hybrid';
  if (type === 'remote') return 'remote';
  if (['onsite', 'inoffice'].includes(type)) return 'onsite';
  const text = `${title} ${location || ''}`;
  if (/\bhybrid\b/i.test(text)) return 'hybrid';
  if (/\bremote\b/i.test(text)) return 'remote';
  if (/\b(?:on[- ]site|in[- ]office)\b/i.test(text)) return 'onsite';
  return 'unknown';
}

const CATEGORY_PATTERNS = [
  ['fde', /\bforward[- ]deployed\b|\bfde\b/i],
  ['cybersecurity', /\bcyber[- ]?security\b|\b(?:security engineer|application security|security analyst|information security)\b/i],
  ['ai_ml', /\b(?:artificial intelligence|machine learning|generative ai|applied scientist|deep learning|ai|ml|nlp|llm)\b/i],
  ['data_science', /\b(?:data scien\w+|data engineer|data analy\w+|business intelligence)\b/i],
  ['devops', /\bdev[- ]?ops\b|\b(?:site reliability|sre|platform engineer)\b/i],
  ['cloud', /\bcloud\b/i],
  ['full_stack', /\bfull[- ]?stack\b/i],
  ['backend', /\bback[- ]?end\b/i],
  ['frontend', /\bfront[- ]?end\b/i],
  ['software_engineering', /\b(?:software|sde|swe|developer|programmer)\b/i]
];

export function categoryForTitle(title) {
  return CATEGORY_PATTERNS.find(([, pattern]) => pattern.test(title))?.[0] || 'other';
}

function applicationIdentity(value, provider) {
  const url = new URL(value);
  url.hash = '';
  url.pathname = url.pathname.replace(/\/+$/, '');
  if (provider === 'custom') {
    for (const key of [...url.searchParams.keys()]) {
      if (/^utm_/i.test(key) || ['source', 'ref', 'referrer'].includes(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
  } else {
    const ghJid = provider === 'greenhouse' ? url.searchParams.get('gh_jid') : null;
    url.search = ghJid ? `?gh_jid=${encodeURIComponent(ghJid)}` : '';
    if (provider === 'greenhouse' && url.host === 'boards.greenhouse.io') url.host = 'job-boards.greenhouse.io';
    if (['lever', 'ashby'].includes(provider)) url.pathname = url.pathname.replace(/\/apply$/, '');
  }
  return url.href;
}

function salaryFrom(value) {
  if (value && typeof value === 'object') {
    const from = value.min ?? value.salary_from;
    const to = value.max ?? value.salary_to;
    const currency = textValue(value.currency || value.salary_currency, 12)?.toUpperCase();
    if (Number.isFinite(from) && Number.isFinite(to) && currency) {
      return `${currency} ${from}–${to}${value.interval ? ' / ' + textValue(value.interval, 30) : ''}`;
    }
    return null;
  }
  return textValue(value, 1000);
}

export function recordsFromListings(source, listings, now, selectLocation) {
  const seenIds = new Set();
  const seenURLs = new Set();
  const records = [];
  for (const listing of listings) {
    if (listing.hidden) continue;
    const title = textValue(listing.title, 350);
    if (!title) throw new Error('Career feed returned a listing without an original title.');
    const urls = listing.urls || [];
    const applicationUrl = urls.map((url) => officialApplicationURL(source, url)).find(Boolean);
    if (!applicationUrl) {
      throw new Error('Career feed returned a listing without a job-specific official application URL.');
    }
    const applicationKey = applicationIdentity(applicationUrl, source.provider);
    const idValue = typeof listing.id === 'string' || typeof listing.id === 'number' ? String(listing.id).trim() : '';
    const externalId = idValue && idValue.length <= 2000 && !idValue.includes('\0') ? idValue : `url:${hash(applicationKey)}`;
    if (seenIds.has(externalId) || seenURLs.has(applicationKey)) continue;
    seenIds.add(externalId);
    seenURLs.add(applicationKey);

    const description = textValue(listing.description, 40_000);
    const location = locationFrom(listing.locations, selectLocation);
    if (selectLocation && !location.location_text) continue;
    const employment = employmentFor(listing.employment, title);
    const experience = experienceFrom(description || '');
    const level = experienceLevel(listing.level, title, employment, experience.experience_min_years);
    const opportunity = ['internship', 'graduate', 'apprenticeship'].includes(employment)
      ? employment
      : level === 'fresher' ? 'fresher' : employment || 'unknown';
    const deadline = validDate(listing.deadline);
    const graduationYear = (description || '').match(/\b(?:graduat(?:e|ing|ion)(?:\s+in|\s+year)?|class\s+of)\s*(20\d{2})\b/i);
    records.push({
      external_job_id:externalId,
      title,
      original_title:title,
      description,
      ...location,
      job_type:opportunity,
      employment_type:employment,
      experience_level:level,
      job_category:categoryForTitle(title),
      work_mode:workMode(listing.workMode, location.location_text, title),
      ...experience,
      salary_text:salaryFrom(listing.salary),
      graduation_year:graduationYear && Number(graduationYear[1]) >= 2020 ? Number(graduationYear[1]) : null,
      posted_at:validDate(listing.posted),
      application_deadline:deadline,
      application_url:applicationUrl,
      status:deadline && Date.parse(deadline) <= Date.parse(now) ? 'expired' : 'active',
      source_payload:{
        board_id:source.board_id,
        career_url:source.career_url,
        provider_updated_at:validDate(listing.updated)
      }
    });
  }
  return records;
}

function databaseFailure(operation, error) {
  const message = error?.code === 'PGRST202'
    ? 'Apply the global collection database migration before synchronizing sources.'
    : `Could not ${operation}: ${error?.message || 'database request failed'}`;
  return new Error(message);
}

async function claim(client, sourceId, token, limit, now) {
  const {data, error} = await client.rpc('claim_radar_sources', {
    p_now:now, p_source_id:sourceId, p_lease_token:token, p_limit:limit
  });
  if (error) throw databaseFailure('claim career sources', error);
  return data || [];
}

async function syncClaimedSource(client, source, token, options) {
  try {
    const listings = await collectPublicListings(source, options);
    const now = options.now || new Date().toISOString();
    const records = recordsFromListings(source, listings, now);
    if (Buffer.byteLength(JSON.stringify(records)) > 32 * 1024 * 1024) {
      throw new Error('Career feed snapshot exceeds the supported database import size.');
    }
    const {data, error} = await client.rpc('reconcile_radar_source', {
      p_source_id:source.id, p_lease_token:token, p_checked_at:now, p_records:records
    });
    if (error || !data) throw databaseFailure('reconcile the career source snapshot', error);
    return data;
  } catch (error) {
    const now = options.now || new Date().toISOString();
    const retryAfter = Number.isFinite(error.retryAfterMs) ? Math.max(0, error.retryAfterMs) : 0;
    const {error: recordError} = await client.rpc('fail_radar_source', {
      p_source_id:source.id, p_lease_token:token, p_checked_at:now,
      p_message:String(error.message || 'Source synchronization failed.').slice(0, 1000),
      p_retry_after_seconds:Math.min(2_147_483_647, Math.ceil(retryAfter / 1000))
    });
    if (recordError) throw databaseFailure('record the source synchronization failure', recordError);
    throw error;
  }
}

export async function syncVerifiedSource(client, source, options = {}) {
  const now = options.now || new Date().toISOString();
  const token = randomUUID();
  const [claimed] = await claim(client, source.id, token, 1, now);
  if (!claimed) {
    throw Object.assign(new Error('This source is already synchronizing or must wait before another request.'), {status:409});
  }
  return syncClaimedSource(client, claimed, token, options);
}

export async function runDueSourceSync(client, options = {}) {
  const now = options.now || new Date().toISOString();
  const concurrency = Math.min(4, Math.max(1, Math.trunc(Number(options.concurrency)) || 2));
  const token = randomUUID();
  const sources = await claim(client, null, token, concurrency, now);
  return Promise.allSettled(sources.map((source) => syncClaimedSource(client, source, token, options)));
}
