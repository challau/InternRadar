import { readWorkday, identifyWorkdayBoard } from './workday.js';
import { collectPublicListings, officialApplicationURL } from './ats-connectors.js';
import { discoverOfficialSource } from './company-discovery.js';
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
    return recordsFromListings(source, rawListings, now);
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
    const records = recordsFromListings(source, valid, now);
    return Object.assign(records, { partial: true });
  }
}

export async function syncCompanyBoard(store, company, options = {}) {
  const now = options.now || new Date().toISOString();
  const source = buildSourceDescriptor(company);
  try {
    if (company.provider === 'workday') {
      const records = await readWorkday(company, options);
      return store.reconcileCompanyJobs(company.id, records, options.now || new Date().toISOString(), { complete: false });
    }
    const rawListings = await collectPublicListings(source, {
      fetcher: options.fetcher,
      requestTimeoutMs: options.requestTimeoutMs || 30_000,
      signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(90_000)]) : AbortSignal.timeout(90_000),
    });
    const records = normalizeRecordsSafely(source, rawListings, now);
    return store.reconcileCompanyJobs(company.id, records, options.now || new Date().toISOString(), { complete: !records.partial });
  } catch (error) {
    if (options.signal?.aborted) return { cancelled: true };
    store.recordCompanyCheckFailure(company.id, error.message, error.retryAfterMs || 0, now);
    return { error: error.message };
  }
}

export async function checkCompanyWebsite(store, company, options = {}) {
  const now = options.now || new Date().toISOString();
  try {
    if (company.structuredCareers && company.careersUrl) {
      const records = await readStructuredCareers(company, options);
      if (records !== null) {
        store.reconcileCompanyJobs(company.id, records, now, { complete: false });
        return { status: 'structured' };
      }
    }
    const result = await discoverOfficialSource(company.name, company, {
      fetchPage: options.fetchPage,
      includeCareerPage: true,
      additionalBoard: identifyWorkdayBoard,
      scorePage(page, website) {
        page.inspection = inspectCareerPage(page, website);
        const { records } = page.inspection;
        return records === null ? 0 : records.length + 1;
      },
      search: options.search || (async (name) => {
        const label = name.toLowerCase().replace(/[^a-z0-9]/g, '');
        const domains = company.indiaWatchlist ? ['in', 'com', 'io'] : ['com', 'io', 'in'];
        if (label.length < 3 || label.length > 63) return [];
        // Rotate starting domain so one slow destination cannot starve the others.
        const offset = (company.failureCount || 0) % domains.length;
        return [...domains.slice(offset), ...domains.slice(0, offset)].map(tld => `https://${label}.${tld}`);
      }),
      signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
    });
    if (options.signal?.aborted) return { cancelled: true };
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
      if (records !== null) store.reconcileCompanyJobs(company.id, records, now, { complete: false });
    } else {
      store.recordDiscoveryResult(company.id, result, now);
      // The background scheduler owns feed concurrency. Manual checks wait for the first sync.
      if (result.source && company.provider && !options.deferFeed) await syncCompanyBoard(store, company, options);
    }
    return result;
  } catch (error) {
    if (options.signal?.aborted) return { cancelled: true };
    store.recordCompanyCheckFailure(company.id, error.message, error.retryAfterMs || 0, now);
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
    feeds: Math.max(1, Math.min(8, options.boardConcurrency ?? 4)),
    sites: options.discoveryBatchSize === 0 ? 0 : Math.max(1, Math.min(32, options.discoveryConcurrency ?? 28)),
  };
  const counts = { feeds: 0, sites: 0 };
  let lastTickAt;
  let timer;

  function launch(company, lane) {
    if (running.has(company.id)) return running.get(company.id).task;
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
      running.delete(company.id);
      store.setActiveCheckCompany(running.values().next().value?.name);
    });
    running.set(company.id, { name: company.name, task });
    return task;
  }

  function runTick() {
    if (signal.aborted) return;
    lastTickAt = new Date().toISOString();
    store.expireDeadlines();
    if (!store.monitoringEnabled) return;
    const now = Date.now();
    for (const [lane, due] of [['feeds', store.dueBoardCompanies], ['sites', store.dueDiscoveryCompanies]]) {
      const available = capacity[lane] - counts[lane];
      if (available <= 0) continue;
      for (const company of due(now, available, running)) launch(company, lane);
    }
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
      activeNames: [...running.values()].map(entry => entry.name),
    }),
    async check(id) {
      const existing = running.get(id);
      if (existing) await existing.task;
      else {
        const company = store.getCompanyRecord(id);
        if (!company) return null;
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
