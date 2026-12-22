import { workdayReady } from './company-network.js';
import { verifyBoardLead } from './career-leads.js';
import { indiaLocation } from './india.js';
import { identifyExtraBoard, isExtraProvider, readExtraBoard } from './extra-careers.js';
import { readWorkday, identifyWorkdayBoard } from './workday.js';
import { identifyCareerBoard, collectLocalListings, officialApplicationURL } from './ats-connectors.js';
import { discoverOfficialSource, localWebsiteCandidates, inspectOfficialPage } from './company-discovery.js';
import { recordsFromListings } from './verified-monitor.js';
import { readStructuredCareers, inspectCareerPage } from './structured-careers.js';

function buildSourceDescriptor(company) {
  return {
    provider: company.provider,
    board_id: company.boardId,
    career_url: company.careersUrl,
    company_website: company.website,
  };
}

function normalizeRecordsSafely(source, rawListings, now) {
  try {
    return recordsFromListings(source, rawListings, now, indiaLocation);
  } catch (error) {
    if (!/Career feed returned a listing without/.test(error.message)) throw error;
    const valid = rawListings.filter((item) => {
      if (!item || item.hidden) return false;
      const title = typeof item.title === 'string' ? item.title.replace(/<[^>]*>/g, '').trim() : '';
      const hasUrl = (item.urls || []).some((u) => Boolean(officialApplicationURL(source, u)));
      return Boolean(title && hasUrl);
    });
    if (!valid.length && rawListings.some((item) => item && !item.hidden)) {
      throw error;
    }
    // An incomplete snapshot must never remove existing openings.
    const records = recordsFromListings(source, valid, now, indiaLocation);
    return Object.assign(records, { partial: true });
  }
}

export async function syncCompanyBoard(store, company, options = {}) {
  const startedAt = options.now ? Date.parse(options.now) : Date.now();
  const completed = () => options.now || new Date().toISOString();
  const source = buildSourceDescriptor(company);
  try {
    if (company.provider === 'workday' || isExtraProvider(company.provider)) {
      const read = company.provider === 'workday' ? readWorkday : readExtraBoard;
      const records = await read(company, { ...options, indiaOnly: true });
      return store.reconcileCompanyJobs(company.id, records, completed(), { complete: false, startedAt });
    }
    const records = await collectLocalListings(source, {
      fetcher: options.fetcher,
      now: options.now,
      indiaOnly: true,
      requestTimeoutMs: options.requestTimeoutMs || 30_000,
      signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(90_000)]) : AbortSignal.timeout(90_000),
    }, raw => normalizeRecordsSafely(source, raw, completed()));
    return store.reconcileCompanyJobs(company.id, records, completed(), { complete: !records.partial, startedAt });
  } catch (error) {
    if (options.signal?.aborted) return { cancelled: true };
    store.recordCompanyCheckFailure(company.id, error.message, error.retryAfterMs || 0, completed());
    return { error: error.message };
  }
}

export async function checkCompanyWebsite(store, company, options = {}) {
  const startedAt = options.now ? Date.parse(options.now) : Date.now();
  const completed = () => options.now || new Date().toISOString();
  try {
    if (company.structuredCareers && company.careersUrl) {
      const records = await readStructuredCareers(company, options);
      if (options.signal?.aborted) return { cancelled: true };
      if (records !== null) {
        store.reconcileCompanyJobs(company.id, records, completed(), { complete: false, startedAt });
        return { status: 'structured' };
      }
    }
    const discoveryOptions = {
      pageLead: company.pageLead,
      fetchPage: options.fetchPage,
      includeCareerPage: true,
      additionalBoard: url => identifyWorkdayBoard(url) || identifyExtraBoard(url),
      scorePage(page, website) {
        page.inspection = inspectCareerPage(page, website);
        const { records } = page.inspection;
        return records === null ? 0 : records.filter(indiaLocation).length + 1;
      },
      search: options.search || (async name => localWebsiteCandidates(name, company)),
      signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
    };
    let result;
    if (!result && !company.provider && company.boardLead &&
        (!company.lastLeadAttempt || startedAt - Date.parse(company.lastLeadAttempt) >= 6 * 3600000)) {
      company.lastLeadAttempt = completed();
      const board = identifyCareerBoard(company.boardLead) || discoveryOptions.additionalBoard(company.boardLead);
      // Failed directory leads must not prevent discovery on the corporate site.
      result = await verifyBoardLead(company, board, {
        ...discoveryOptions, fetcher:options.fetcher,
        signal:AbortSignal.any([discoveryOptions.signal, AbortSignal.timeout(8000)]),
      }).catch(() => null);
    }
    if (!result && company.officialPage && !company.provider) {
      result = await inspectOfficialPage(company, discoveryOptions);
    }
    result ||= await discoverOfficialSource(company.name, company, discoveryOptions);
    if (options.signal?.aborted) return { cancelled: true };
    const now = completed();
    if (company.provider && (!result.source || (result.source.provider === company.provider &&
        result.source.boardId.toLowerCase() === company.boardId.toLowerCase()))) {
      // Discovery cannot turn a dead board into a successful check. Try the original
      // feed again later in case this was a temporary migration.
      store.recordCompanyCheckFailure(company.id, 'No replacement job board found yet.', 0, now);
      return result;
    }
    if (!result.source && result.page) {
      const { records, pageHash } = result.page.inspection || inspectCareerPage(result.page, result.website);
      result.pageHash = pageHash;
      store.recordDiscoveryResult(company.id, result, now);
      if (records !== null) store.reconcileCompanyJobs(company.id, records, now, { complete: false, startedAt });
    } else {
      store.recordDiscoveryResult(company.id, result, now);
      // The background scheduler owns feed concurrency. Manual checks wait for the first sync.
      if (result.source && company.provider && !options.deferFeed) await syncCompanyBoard(store, company, options);
    }
    return result;
  } catch (error) {
    if (options.signal?.aborted) return { cancelled: true };
    store.recordCompanyCheckFailure(company.id, error.message, error.retryAfterMs || 0, completed());
    return { status: 'needs_review', error: error.message };
  }
}

export async function checkCompanyNow(store, companyId, options = {}) {
  const company = store.getCompanyRecord(companyId);
  if (!company) {
    throw Object.assign(new Error('Company not found.'), { status: 404 });
  }
  store.setActiveCheckCompany(company.name);
  try {
    if (company.provider && company.boardId) {
      await syncCompanyBoard(store, company, options);
    } else {
      await checkCompanyWebsite(store, company, options);
    }
    return store.getCompany(company.id);
  } finally {
    store.setActiveCheckCompany(null);
  }
}

// A slot is released by each individual completion, never by the slowest site in a batch.
export function startHourlyMonitor(store, options = {}) {
  const running = new Map();
  const stopController = new AbortController();
  const signal = stopController.signal;
  const capacity = {
    feeds: Math.max(1, Math.min(24, options.boardConcurrency ?? 24)),
    sites: options.discoveryBatchSize === 0 ? 0 : Math.max(1, Math.min(32, options.discoveryConcurrency ?? 28)),
  };
  const counts = { feeds: 0, sites: 0 };
  // A slow paginated board or a queue behind one host's rate limit must
  // leave slots for unrelated hosts. The HTTP reader also paces each host.
  const providerLimits = new Map([
    ['smartrecruiters', 2], ['workday', 1], ['structured', 4],
    ['lever', 7], ['greenhouse', 5], ['ashby', 5],
  ]);
  const providerCounts = new Map();
  let feeds = [];
  let sites = [];
  let lastTickAt;
  let timer;

  function launch(company, lane) {
    if (running.has(company.id)) return running.get(company.id).task;
    const provider = lane === 'feeds' ? company.provider || 'structured' : null;
    if (provider) providerCounts.set(provider, (providerCounts.get(provider) || 0) + 1);
    counts[lane]++;
    const task = Promise.resolve().then(() => {
      if (signal.aborted) return;
      const recover = company.failureCount >= 2 && /HTTP (404|410)\b/.test(company.lastError || '');
      const operation = company.provider && company.boardId && !recover ? syncCompanyBoard : checkCompanyWebsite;
      return operation(store, company, { ...options, deferFeed: true, signal });
    }).catch(error => {
      if (!signal.aborted) store.recordCompanyCheckFailure(company.id, error.message);
    }).finally(() => {
      counts[lane]--;
      if (provider) providerCounts.set(provider, providerCounts.get(provider) - 1);
      running.delete(company.id);
      fill(lane);
      store.setActiveCheckCompany(running.values().next().value?.name);
    });
    running.set(company.id, { name: company.name, task });
    return task;
  }

  // Refill on completion from a bounded batch. Recheck eligibility because
  // manual requests and discovery can change a queued company between ticks.
  function fill(lane) {
    if (signal.aborted || !store.monitoringEnabled) return;
    const feed = lane === 'feeds';
    const queue = feed ? feeds : sites;
    const now = Date.now();
    for (let i = 0; i < queue.length && counts[lane] < capacity[lane];) {
      const c = queue[i];
      if (!c.monitoringEnabled || running.has(c.id) || Date.parse(c.nextCheckAt) > now ||
          Boolean((c.provider && c.boardId) || c.structuredCareers) !== feed) {
        queue.splice(i, 1);
        continue;
      }
      const provider = c.provider || 'structured';
      if (feed && ((provider === 'workday' && !workdayReady(now)) ||
          (providerCounts.get(provider) || 0) >= (providerLimits.get(provider) || 3))) {
        i++;
        continue;
      }
      queue.splice(i, 1);
      launch(c, lane);
    }
  }

  function runTick() {
    if (signal.aborted) return;
    lastTickAt = new Date().toISOString();
    store.expireDeadlines();
    if (!store.monitoringEnabled) return;
    const now = Date.now();
    feeds = store.dueBoardCompanies(now, Infinity, running);
    if (sites.length < capacity.sites) {
      sites = store.dueDiscoveryCompanies(now, capacity.sites * 4, running);
    }
    fill('feeds');
    fill('sites');
    store.setActiveCheckCompany(running.values().next().value?.name);
  }

  function tick() {
    try { runTick(); }
    catch (error) { console.error('Monitor scheduling error', error.message); }
  }
  function start() {
    if (timer || signal.aborted) return;
    timer = setInterval(tick, Math.max(250, options.tickMs ?? 1000));
    timer.unref?.();
    tick();
  }
  if (!options.deferMonitor) start();
  return {
    start, runTick: tick,
    status: () => ({
      lastTickAt, activeFeeds: counts.feeds, activeDiscovery: counts.sites,
      activeByProvider: Object.fromEntries(providerCounts),
      activeNames: [...running.values()].map(entry => entry.name),
    }),
    async check(id) {
      const existing = running.get(id);
      if (existing) await existing.task;
      else {
        const company = store.getCompanyRecord(id);
        if (!company) return null;
        if (company.status === 'sync_failed' && Date.parse(company.nextCheckAt) > Date.now()) return store.getCompany(id);
        await launch(company, company.provider ? 'feeds' : 'sites');
      }
      const updated = store.getCompanyRecord(id);
      if (updated?.status === 'pending_sync' && !signal.aborted) await launch(updated, 'feeds');
      return store.getCompany(id);
    },
    async stop() {
      clearInterval(timer);
      stopController.abort();
      await Promise.allSettled([...running.values()].map(entry => entry.task));
    },
  };
}
