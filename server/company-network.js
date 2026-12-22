import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { BlockList, isIP } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

const USER_AGENT = 'InternRadarBot/1.0';
const redirects = new Set([301, 302, 303, 307, 308]);
const denied = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
]) denied.addSubnet(address, bits, 'ipv4');
for (const [address, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) {
  denied.addSubnet(address, bits, 'ipv6');
}
const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');
const nextRequest = new Map();
const robotRules = new Map();
// Tenants use separate hosts but can share a request quota. Pause Workday
// after throttling, including a 429 from robots.txt, without stalling other ATSs.
let workdayNext = 0;
export const workdayReady = (now = Date.now()) => now >= workdayNext;

async function paceWorkday(signal) {
  while (!workdayReady()) {
    const ms = workdayNext - Date.now();
    if (ms > 3000) {
      const error = new PublicFetchError('Workday rate limit. Retry later.', 'RATE_LIMITED');
      error.retryAfterMs = ms;
      throw error;
    }
    await delay(Math.max(1, ms), undefined, {signal});
  }
  workdayNext = Date.now() + 1500;
}
// Keep one rotation of the directory. Evicting after only 2,000 hosts
// caused a fresh robots request on almost every visit to a known site.
const MAX_CACHE_ENTRIES = 25_000;
const MAX_RULE_BYTES = 32 * 1024 * 1024;
let ruleBytes = 0;

function cacheRules(origin, rules) {
  function evict(key) {
    ruleBytes -= robotRules.get(key).bytes;
    robotRules.delete(key);
  }
  if (robotRules.has(origin)) evict(origin);
  const bytes = Buffer.byteLength(rules);
  if (bytes > MAX_RULE_BYTES) return;
  while (robotRules.size >= MAX_CACHE_ENTRIES || ruleBytes + bytes > MAX_RULE_BYTES) {
    evict(robotRules.keys().next().value);
  }
  ruleBytes += bytes;
  robotRules.set(origin, { rules, bytes, expires: Date.now() + 3_600_000 });
}

export class PublicFetchError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

export function parsePublicUrl(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new PublicFetchError('Enter a public HTTPS website URL.', 'INVALID_DESTINATION');
  }
  const hostname = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !/^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z\d][a-z\d-]{1,62}$/i.test(hostname) ||
      isIP(hostname) || /(?:^|\.)(?:localhost|local|internal|test|invalid|example|home\.arpa|onion|lan)$/.test(hostname) ||
      url.href.length > 2048) {
    throw new PublicFetchError('Only public HTTPS hostnames are allowed.', 'INVALID_DESTINATION');
  }
  url.hash = '';
  return url;
}

export function isPublicAddress(address) {
  const family = isIP(address);
  if (family === 4) return !denied.check(address, 'ipv4');
  return family === 6 && globalIpv6.check(address, 'ipv6') && !denied.check(address, 'ipv6');
}

function abortable(start, signal) {
  // Never create a DNS promise after cancellation. Its rejection would have no handler.
  signal.throwIfAborted();
  const promise = Promise.resolve(start());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

function boundedSet(map, key, value) {
  map.delete(key);
  map.set(key, value);
  if (map.size > MAX_CACHE_ENTRIES) map.delete(map.keys().next().value);
}

async function waitForHost(host, intervalMs, signal) {
  const now = Date.now();
  const slot = nextRequest.get(host) || now;
  const wait = Math.max(0, slot - now);
  if (wait > 3000) throw new PublicFetchError('Site request limit reached; retry later.', 'RATE_LIMITED');
  boundedSet(nextRequest, host, Math.max(now, slot) + intervalMs);
  if (wait) await delay(wait, undefined, { signal });
}

const decompress = promisify(gunzip);

export async function decodePage(body, encoding, maxBytes) {
  if (body.length > maxBytes) throw new PublicFetchError('Site response exceeds the size limit.', 'UNUSABLE_RESPONSE');
  if (!encoding || encoding === 'identity') return body;
  if (encoding === 'gzip') {
    try { return await decompress(body, { maxOutputLength: maxBytes }); }
    catch { throw new PublicFetchError('Invalid or oversized compressed page.', 'UNUSABLE_RESPONSE'); }
  }
  throw new PublicFetchError('Unsupported page encoding.', 'UNUSABLE_RESPONSE');
}

function requestUrl(url, pin, { signal, maxBytes, headers }) {
  return new Promise((resolve, reject) => {
    const req = request(url, {
      agent: false,
      maxHeaderSize: 65536,
      family: pin.family,
      signal,
      lookup: (_hostname, options, callback) => {
        if (options.all) callback(null, [pin]);
        else callback(null, pin.address, pin.family);
      },
      headers: {
        accept: new Headers(headers).get('accept') || 'text/html, application/json, text/plain',
        'accept-encoding': 'gzip',
        'user-agent': USER_AGENT
      }
    }, (incoming) => {
      const status = incoming.statusCode;
      if (!Number.isInteger(status) || status < 200 || status > 599) {
        incoming.destroy();
        reject(new PublicFetchError('Invalid HTTP status.', 'UNUSABLE_RESPONSE'));
        return;
      }
      const responseHeaders = new Headers();
      for (const name of ['content-type', 'location', 'retry-after', 'x-robots-tag']) {
        if (incoming.headers[name]) responseHeaders.set(name, incoming.headers[name]);
      }
      const respond = (body) => {
        const response = new Response(body, { status, headers: responseHeaders });
        Object.defineProperty(response, 'url', { value: url.href });
        resolve(response);
      };
      if (redirects.has(status) || status >= 400 || [204, 205, 304].includes(status)) {
        incoming.destroy();
        respond(null);
        return;
      }
      if (Number(incoming.headers['content-length']) > maxBytes) {
        incoming.destroy();
        reject(new PublicFetchError('Site returned an unsupported or oversized response.', 'UNUSABLE_RESPONSE'));
        return;
      }
      const chunks = [];
      let received = 0;
      incoming.on('error', reject);
      incoming.on('data', (chunk) => {
        received += chunk.length;
        if (received > maxBytes) {
          incoming.destroy(new PublicFetchError('Site response exceeds the size limit.', 'UNUSABLE_RESPONSE'));
          return;
        }
        chunks.push(chunk);
      });
      incoming.on('end', () => {
        decodePage(Buffer.concat(chunks, received), incoming.headers['content-encoding'], maxBytes)
          .then(respond).catch(reject);
      });
    });
    req.on('error', reject);
    req.end();
  });
}

export async function fetchPublicUrl(input, options = {}) {
  const {
    headers, allowedHosts, beforeRequest, timeoutMs = 12_000, lookupHost = lookup,
    transport = requestUrl, maxBytes = 2_097_152, minIntervalMs = 1000
  } = options;
  const signal = options.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs);
  let url = parsePublicUrl(input);
  for (let hop = 0; hop <= 5; hop++) {
    signal.throwIfAborted();
    if (allowedHosts && !allowedHosts.has(url.hostname)) {
      throw new PublicFetchError('The destination is outside the allowed host list.', 'INVALID_DESTINATION');
    }
    const crawlDelay = beforeRequest ? await beforeRequest(url, signal) : 0;
    const records = await abortable(() => lookupHost(url.hostname, { all: true, verbatim: true }), signal);
    if (!records.length || records.some(({ address }) => !isPublicAddress(address))) {
      throw new PublicFetchError('The site does not resolve exclusively to public addresses.', 'INVALID_DESTINATION');
    }
    await waitForHost(url.hostname, Math.max(minIntervalMs, crawlDelay), signal);
    const workday = url.hostname.endsWith('.myworkdayjobs.com');
    if (workday) await paceWorkday(signal);
    // Use the original hostname for HTTP Host and TLS verification, and only the vetted address for TCP.
    const response = await transport(url, records.find(({ family }) => family === 4) || records[0], {
      signal, headers, maxBytes: Math.min(maxBytes, 10_485_760)
    });
    if (response.status === 429 || response.status === 503) {
      const retryAfter = response.headers.get('retry-after');
      const retryMs = retryAfter && /^\d+$/.test(retryAfter)
        ? Number(retryAfter) * 1000
        : Date.parse(retryAfter) - Date.now();
      if (workday && response.status === 429) {
        const pause = Number.isFinite(retryMs) && retryMs > 0 ? retryMs : 60_000;
        workdayNext = Math.max(workdayNext, Date.now() + Math.min(pause, 86_400_000));
      }
      if (Number.isFinite(retryMs) && retryMs > 0) {
        boundedSet(nextRequest, url.hostname, Date.now() + Math.min(retryMs, 86_400_000));
      }
    }
    if (!redirects.has(response.status)) return response;
    const location = response.headers.get('location');
    if (!location) return response;
    url = parsePublicUrl(new URL(location, url));
    // A career link may redirect straight to a hosted board. Report its location
    // without making an outbound request to a host outside the employer list.
    if (allowedHosts && !allowedHosts.has(url.hostname) && options.onExternalRedirect) {
      options.onExternalRedirect(url);
    }
  }
  throw new PublicFetchError('Site returned too many redirects.', 'UNUSABLE_RESPONSE');
}

const normalizeRobotsPath = (value) => encodeURI(value).replace(/%25([\da-f]{2})/gi, '%$1')
  .replace(/%([\da-f]{2})/gi, (_, hex) => {
    const character = String.fromCharCode(parseInt(hex, 16));
    return /[\w.~\-]/.test(character) ? character : `%${hex.toUpperCase()}`;
  });

function robotsGroups(text) {
  const groups = [];
  let current;
  for (const line of text.split(/\r?\n/)) {
    const parts = line.split('#', 1)[0].match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/);
    if (!parts) continue;
    const field = parts[1].toLowerCase();
    const value = parts[2];
    if (field === 'user-agent') {
      if (!current || current.hasDirectives) {
        current = { agents: [], rules: [], delay: 0, hasDirectives: false };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
    } else if (current && ['allow', 'disallow', 'crawl-delay'].includes(field)) {
      current.hasDirectives = true;
      if (field === 'crawl-delay') {
        if (/^\d+(?:\.\d+)?$/.test(value)) current.delay = Math.max(current.delay, Number(value) * 1000);
      } else if (value.startsWith('/')) {
        current.rules.push({ allow: field === 'allow', path: normalizeRobotsPath(value) });
      }
    }
  }
  const specific = groups.filter(({ agents }) => agents.includes('internradarbot'));
  return specific.length ? specific : groups.filter(({ agents }) => agents.includes('*'));
}

// Match wildcard patterns without executing regular expressions derived from external content.
function matchesRobotsRule(pattern, value) {
  const anchored = pattern.endsWith('$');
  const normalized = anchored ? pattern.slice(0, -1) : pattern;
  const parts = normalized.split('*');
  if (!value.startsWith(parts[0])) return false;
  if (parts.length === 1) return !anchored || value.length === normalized.length;
  let from = parts[0].length;
  for (const part of parts.slice(1, -1)) {
    const match = value.indexOf(part, from);
    if (match < 0) return false;
    from = match + part.length;
  }
  const last = parts.at(-1);
  return anchored ? value.endsWith(last) && value.length - last.length >= from : value.includes(last, from);
}

export function robotsAllows(text, path) {
  const groups = robotsGroups(text);
  const normalized = normalizeRobotsPath(path);
  let mostSpecific;
  for (const rule of groups.flatMap(({ rules }) => rules)) {
    if (rule.path.length > 4096 || !matchesRobotsRule(rule.path, normalized)) continue;
    if (!mostSpecific || rule.path.length > mostSpecific.path.length ||
        (rule.path.length === mostSpecific.path.length && rule.allow)) mostSpecific = rule;
  }
  return { allowed: mostSpecific?.allow ?? true, delayMs: Math.max(0, ...groups.map(({ delay }) => delay)) };
}

async function readRobots(url, options) {
  const cached = robotRules.get(url.origin);
  if (cached?.expires > Date.now()) return cached.rules;
  const response = await fetchPublicUrl(new URL('/robots.txt', url.origin), {
    ...options, onExternalRedirect: undefined, maxBytes: 512_000, headers: { accept: 'text/plain' }
  });
  if (![404, 410].includes(response.status) && !response.ok) {
    const error = new PublicFetchError('The site’s robots policy could not be checked (HTTP ' + response.status + ').', 'ROBOTS_UNAVAILABLE');
    error.retryAfterMs = Math.max(0, (nextRequest.get(url.hostname) || 0) - Date.now());
    throw error;
  }
  const rules = response.ok ? await response.text() : '';
  cacheRules(url.origin, rules);
  return rules;
}

export async function fetchRobotsAllowed(input, options = {}) {
  return fetchPublicUrl(input, {
    ...options,
    beforeRequest: async (url, signal) => {
      const rules = await readRobots(url, { ...options, signal, beforeRequest: undefined });
      const { allowed, delayMs } = robotsAllows(rules, `${url.pathname}${url.search}`);
      if (!allowed || delayMs > 60_000) {
        throw new PublicFetchError('The site’s robots policy does not permit this request.', 'ROBOTS_DISALLOWED');
      }
      return delayMs;
    }
  });
}
