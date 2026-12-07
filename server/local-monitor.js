import { collectPublicListings, officialApplicationURL } from './ats-connectors.js';
import { discoverOfficialSource } from './company-discovery.js';
import { recordsFromListings } from './verified-monitor.js';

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
      const title = typeof item.title === 'string' ? item.title.trim() : '';
      const hasUrl = (item.urls || []).some((u) => Boolean(officialApplicationURL(source, u)));
      return Boolean(title && hasUrl);
    });
    if (!valid.length && rawListings.some((item) => item && !item.hidden)) {
      throw error;
    }
    return recordsFromListings(source, valid, now);
  }
}

export async function syncCompanyBoard(store, company, options = {}) {
  const now = options.now || new Date().toISOString();
  const source = buildSourceDescriptor(company);
  try {
    const rawListings = await collectPublicListings(source, {
      fetcher: options.fetcher,
      requestTimeoutMs: options.requestTimeoutMs || 30_000,
      signal: options.signal || AbortSignal.timeout(90_000),
    });
    const records = normalizeRecordsSafely(source, rawListings, now);
    return store.reconcileCompanyJobs(company.id, records, now);
  } catch (error) {
    store.recordCompanyCheckFailure(company.id, error.message, error.retryAfterMs || 0, now);
    return { error: error.message };
  }
}

export async function checkCompanyWebsite(store, company, options = {}) {
  const now = options.now || new Date().toISOString();
  try {
    const result = await discoverOfficialSource(company.name, company, {
      fetchPage: options.fetchPage,
      search: options.search || (async () => []),
      signal: options.signal || AbortSignal.timeout(12_000),
    });
    store.recordDiscoveryResult(company.id, result, now);
    const updated = store.getCompanyRecord(company.id);
    if (updated?.provider && updated?.boardId) {
      await syncCompanyBoard(store, updated, options);
    }
    return result;
  } catch (error) {
    store.recordDiscoveryResult(
      company.id,
      { status: 'needs_review', message: error.message },
      now,
    );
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
    } else if (company.website) {
      await checkCompanyWebsite(store, company, options);
    } else {
      store.recordDiscoveryResult(company.id, { status: 'needs_review' });
    }
    return store.getCompany(company.id);
  } finally {
    store.setActiveCheckCompany(null);
  }
}

async function runPool(items, concurrency, task) {
  let index = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const item = items[index++];
      await task(item);
    }
  });
  await Promise.all(workers);
}

export function startHourlyMonitor(store, options = {}) {
  const tickMs = Math.max(1000, options.tickMs || 15_000);
  const boardConcurrency = Math.max(1, Math.min(6, options.boardConcurrency || 4));
  const discoveryBatchSize = Math.max(0, Math.min(20, options.discoveryBatchSize ?? 6));
  const discoveryConcurrency = Math.max(1, Math.min(4, options.discoveryConcurrency || 3));

  let stopped = false;
  let running = null;
  let timer = null;

  async function runTick() {
    if (stopped || running) return running;
    running = (async () => {
      if (!store.getStatus().monitoringEnabled) {
        store.setActiveCheckCompany(null);
        return;
      }

      // Sync all due verified ATS boards first (up to 4 cycles per tick during initial boot).
      for (let round = 0; round < 15 && !stopped; round++) {
        if (!store.getStatus().monitoringEnabled) break;
        const dueBoards = store.dueBoardCompanies(Date.now(), boardConcurrency * 2);
        if (!dueBoards.length) break;
        store.setActiveCheckCompany(dueBoards.map((c) => c.name).slice(0, 2).join(', '));
        await runPool(dueBoards, boardConcurrency, async (company) => {
          if (stopped) return;
          await syncCompanyBoard(store, company, options);
        });
      }

      // Politely check due directory websites for career pages & ATS boards across the hour.
      if (!stopped && store.getStatus().monitoringEnabled && discoveryBatchSize > 0) {
        const dueSites = store.dueDiscoveryCompanies(Date.now(), discoveryBatchSize);
        if (dueSites.length) {
          store.setActiveCheckCompany(dueSites[0].name);
          await runPool(dueSites, discoveryConcurrency, async (company) => {
            if (stopped) return;
            await checkCompanyWebsite(store, company, options);
          });
        }
      }
      store.setActiveCheckCompany(null);
    })()
      .catch((error) => {
        console.error('Hourly monitor tick error:', error.message);
      })
      .finally(() => {
        running = null;
        if (!stopped) {
          timer = setTimeout(() => {
            void runTick();
          }, tickMs);
          timer.unref?.();
        }
      });

    return running;
  }

  void runTick();

  return {
    runTick,
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}
