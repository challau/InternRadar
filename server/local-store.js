import { readFileSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { classifyEarlyCareerRole, scoreRoleMatch } from '../shared/early-career.js';
import { identifyCareerBoard, parseCareerHttps } from './ats-connectors.js';
import { normalizeCompanyName } from './company-discovery.js';

export const HOURLY_INTERVAL_MINUTES = 60;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

function slugId(name, index) {
  const slug = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${slug || 'company'}-${index}`;
}

function safeHttps(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let candidate = value.trim();
  if (/^http:\/\//i.test(candidate)) candidate = `https://${candidate.slice(7)}`;
  else if (!/^https?:\/\//i.test(candidate) && /^[a-z0-9.-]+\.[a-z]{2,}(?:\/.*)?$/i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  const parsed = parseCareerHttps(candidate);
  return parsed ? parsed.href : null;
}

function buildSeedMap(seedPath) {
  const map = new Map();
  let seeds = [];
  try {
    seeds = JSON.parse(readFileSync(seedPath, 'utf8'));
  } catch {
    return map;
  }
  for (const seed of seeds) {
    if (!seed?.name || !seed?.provider || !seed?.boardId || !seed?.careerUrl) continue;
    map.set(seed.name.trim().toLowerCase(), {
      provider: seed.provider,
      boardId: seed.boardId,
      careerUrl: seed.careerUrl,
      website: safeHttps(seed.website),
    });
  }
  return map;
}

function loadBundledDirectory(companiesPath, seedPath) {
  const seedMap = buildSeedMap(seedPath);
  const rawLines = readFileSync(companiesPath, 'utf8').splitlines
    ? readFileSync(companiesPath, 'utf8').splitlines()
    : readFileSync(companiesPath, 'utf8').split(/\r?\n/);
  const list = [];
  const seenNames = new Set();

  let seq = 1;
  for (const line of rawLines) {
    if (!line.trim()) continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const name = String(parsed.name || '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seenNames.has(key)) continue;
    seenNames.add(key);

    const seed = seedMap.get(key);
    const careerUrl = safeHttps(seed?.careerUrl || parsed.careerUrl);
    const identified = careerUrl ? identifyCareerBoard(careerUrl) : null;
    const provider = seed?.provider || identified?.provider || null;
    const boardId = seed?.boardId || identified?.boardId || null;
    const resolvedCareerUrl = identified?.careerUrl || careerUrl || null;

    list.push({
      id: slugId(name, seq++),
      name,
      country: parsed.country || (parsed.indiaWatchlist ? 'India' : null),
      website: safeHttps(parsed.website) || seed?.website || null,
      careersUrl: resolvedCareerUrl,
      provider,
      boardId,
      indiaWatchlist: Boolean(parsed.indiaWatchlist),
      category: parsed.category || null,
      pollIntervalMinutes: HOURLY_INTERVAL_MINUTES,
      monitoringEnabled: true,
      status: provider ? 'pending_sync' : 'queued_hourly',
      lastCheckedAt: null,
      lastSuccessfulAt: null,
      nextCheckAt: null,
      failureCount: 0,
      lastError: null,
      internshipCount: 0,
      fresherCount: 0,
      activeRoleCount: 0,
    });
  }
  return list;
}

export async function createLocalStore({
  dataDir = path.resolve(process.cwd(), 'data'),
  statePath = path.resolve(process.cwd(), '.radar/state.json'),
} = {}) {
  const companiesPath = path.join(dataDir, 'companies.jsonl');
  const seedPath = path.join(dataDir, 'seed-boards.json');

  const bundled = loadBundledDirectory(companiesPath, seedPath);
  const companiesByKey = new Map();
  const companiesById = new Map();
  const companies = [];

  for (const item of bundled) {
    const key = item.name.toLowerCase();
    companiesByKey.set(key, item);
    companiesById.set(item.id, item);
    companies.push(item);
  }

  let monitoringEnabled = true;
  let activity = [];
  const jobsById = new Map();

  try {
    const savedRaw = await readFile(statePath, 'utf8');
    const saved = JSON.parse(savedRaw);
    if (typeof saved.monitoringEnabled === 'boolean') {
      monitoringEnabled = saved.monitoringEnabled;
    }
    if (Array.isArray(saved.activity)) {
      activity = saved.activity.slice(0, 150);
    }
    if (Array.isArray(saved.companies)) {
      for (const savedCompany of saved.companies) {
        if (!savedCompany?.name) continue;
        const key = savedCompany.name.trim().toLowerCase();
        const existing = companiesByKey.get(key) || companiesById.get(savedCompany.id);
        if (existing) {
          existing.website = existing.website || safeHttps(savedCompany.website);
          if (!existing.provider && savedCompany.provider && savedCompany.boardId) {
            existing.provider = savedCompany.provider;
            existing.boardId = savedCompany.boardId;
            existing.careersUrl = safeHttps(savedCompany.careersUrl) || existing.careersUrl;
          } else if (!existing.careersUrl && savedCompany.careersUrl) {
            existing.careersUrl = safeHttps(savedCompany.careersUrl);
          }
          existing.monitoringEnabled = savedCompany.monitoringEnabled !== false;
          existing.pollIntervalMinutes = HOURLY_INTERVAL_MINUTES;
          existing.status = savedCompany.status || existing.status;
          existing.lastCheckedAt = savedCompany.lastCheckedAt || null;
          existing.lastSuccessfulAt = savedCompany.lastSuccessfulAt || null;
          existing.nextCheckAt = savedCompany.nextCheckAt || null;
          existing.failureCount = Number(savedCompany.failureCount) || 0;
          existing.lastError = savedCompany.lastError || null;
        } else {
          const custom = {
            ...savedCompany,
            pollIntervalMinutes: HOURLY_INTERVAL_MINUTES,
            monitoringEnabled: savedCompany.monitoringEnabled !== false,
            internshipCount: 0,
            fresherCount: 0,
            activeRoleCount: 0,
          };
          companiesByKey.set(key, custom);
          companiesById.set(custom.id, custom);
          companies.push(custom);
        }
      }
    }
    if (Array.isArray(saved.jobs)) {
      for (const job of saved.jobs) {
        if (!job?.id || !job?.companyId || !companiesById.has(job.companyId)) continue;
        const roleType = classifyEarlyCareerRole({
          title: job.title,
          description: job.description,
          job_type: job.jobType || job.roleType,
          employment_type: job.employmentType,
          experience_level: job.experienceLevel,
          experience_min_years: job.experienceMinYears,
          experience_max_years: job.experienceMaxYears,
        });
        if (!roleType) continue;
        jobsById.set(job.id, { ...job, roleType });
      }
    }
  } catch {
    // Fresh workspace state; initialized from bundled catalog.
  }

  let activeCheckCompany = null;
  let lastBoardSyncAt = null;
  let persistTimer = null;
  let persisting = Promise.resolve();

  function recomputeCompanyCounts(targetCompanyId = null) {
    if (targetCompanyId) {
      const company = companiesById.get(targetCompanyId);
      if (!company) return;
      let internships = 0;
      let freshers = 0;
      for (const job of jobsById.values()) {
        if (job.companyId !== targetCompanyId || job.status !== 'active') continue;
        if (job.roleType === 'internship') internships++;
        else if (job.roleType === 'fresher') freshers++;
      }
      company.internshipCount = internships;
      company.fresherCount = freshers;
      company.activeRoleCount = internships + freshers;
      return;
    }

    for (const company of companies) {
      company.internshipCount = 0;
      company.fresherCount = 0;
      company.activeRoleCount = 0;
      if (company.lastSuccessfulAt && (!lastBoardSyncAt || company.lastSuccessfulAt > lastBoardSyncAt)) {
        lastBoardSyncAt = company.lastSuccessfulAt;
      }
    }
    for (const job of jobsById.values()) {
      if (job.status !== 'active') continue;
      const company = companiesById.get(job.companyId);
      if (!company) continue;
      if (job.roleType === 'internship') company.internshipCount++;
      else if (job.roleType === 'fresher') company.fresherCount++;
      company.activeRoleCount = company.internshipCount + company.fresherCount;
    }
  }

  recomputeCompanyCounts();

  function pushActivity(type, company, message) {
    activity.unshift({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      type,
      companyId: company?.id || null,
      companyName: company?.name || 'System',
      message,
      at: new Date().toISOString(),
    });
    if (activity.length > 150) activity = activity.slice(0, 150);
  }

  async function writeStateNow() {
    await mkdir(path.dirname(statePath), { recursive: true });
    const tmpPath = `${statePath}.${process.pid}.tmp`;
    const payload = JSON.stringify({
      version: 1,
      monitoringEnabled,
      updatedAt: new Date().toISOString(),
      companies: companies.map((c) => ({
        id: c.id,
        name: c.name,
        country: c.country,
        website: c.website,
        careersUrl: c.careersUrl,
        provider: c.provider,
        boardId: c.boardId,
        indiaWatchlist: c.indiaWatchlist,
        category: c.category,
        monitoringEnabled: c.monitoringEnabled,
        status: c.status,
        lastCheckedAt: c.lastCheckedAt,
        lastSuccessfulAt: c.lastSuccessfulAt,
        nextCheckAt: c.nextCheckAt,
        failureCount: c.failureCount,
        lastError: c.lastError,
      })),
      jobs: [...jobsById.values()],
      activity,
    });
    await writeFile(tmpPath, payload, 'utf8');
    await rename(tmpPath, statePath);
  }

  function schedulePersist() {
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      persisting = persisting.then(writeStateNow).catch((err) => {
        console.error('Could not persist state:', err.message);
      });
    }, 350);
    persistTimer.unref?.();
  }

  async function flush() {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    persisting = persisting.then(writeStateNow);
    await persisting;
  }

  function compactCompany(company) {
    return {
      id: company.id,
      name: company.name,
      country: company.country,
      website: company.website,
      careersUrl: company.careersUrl,
      provider: company.provider,
      indiaWatchlist: company.indiaWatchlist,
      category: company.category,
      pollIntervalMinutes: company.pollIntervalMinutes,
      monitoringEnabled: company.monitoringEnabled,
      status: company.status,
      lastCheckedAt: company.lastCheckedAt,
      lastSuccessfulAt: company.lastSuccessfulAt,
      nextCheckAt: company.nextCheckAt,
      lastError: company.lastError,
      internshipCount: company.internshipCount,
      fresherCount: company.fresherCount,
      activeRoleCount: company.activeRoleCount,
    };
  }

  function getStatus() {
    const now = Date.now();
    const hourAgo = now - HOUR_MS;
    let monitoredBoardsCount = 0;
    let checkedLastHourCount = 0;
    let discoveredPortalsCount = 0;
    let companiesWithOpenings = 0;
    let nextBoardSyncAt = null;

    for (const company of companies) {
      if (company.provider) {
        monitoredBoardsCount++;
        if (company.nextCheckAt && (!nextBoardSyncAt || company.nextCheckAt < nextBoardSyncAt)) {
          nextBoardSyncAt = company.nextCheckAt;
        }
      }
      if (company.careersUrl) discoveredPortalsCount++;
      if (company.lastCheckedAt && Date.parse(company.lastCheckedAt) >= hourAgo) {
        checkedLastHourCount++;
      }
      if (company.activeRoleCount > 0) companiesWithOpenings++;
    }

    let totalInternships = 0;
    let totalFreshers = 0;
    for (const job of jobsById.values()) {
      if (job.status !== 'active') continue;
      if (job.roleType === 'internship') totalInternships++;
      else if (job.roleType === 'fresher') totalFreshers++;
    }

    return {
      monitoringEnabled,
      intervalMinutes: HOURLY_INTERVAL_MINUTES,
      totalCompanies: companies.length,
      monitoredBoardsCount,
      checkedLastHourCount,
      discoveredPortalsCount,
      totalInternships,
      totalFreshers,
      totalRoles: totalInternships + totalFreshers,
      companiesWithOpenings,
      lastBoardSyncAt,
      nextBoardSyncAt,
      activeCheckCompany,
      recentActivity: activity.slice(0, 20),
    };
  }

  function queryRoles({
    q = '',
    roleType = 'all',
    companyId = '',
    workMode = 'all',
    page = 1,
    limit = 24,
  } = {}) {
    const cleanQuery = String(q || '').trim().slice(0, 160);
    const cleanType = ['internship', 'fresher'].includes(roleType) ? roleType : 'all';
    const cleanMode = ['remote', 'hybrid', 'onsite'].includes(workMode) ? workMode : 'all';
    const parsedPage = Math.max(1, Number.parseInt(page, 10) || 1);
    const parsedLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 24));

    const matchedBeforeType = [];
    let internshipTotal = 0;
    let fresherTotal = 0;

    for (const job of jobsById.values()) {
      if (job.status !== 'active') continue;
      if (companyId && job.companyId !== companyId) continue;
      if (cleanMode !== 'all' && job.workMode !== cleanMode) continue;

      const score = scoreRoleMatch(job, cleanQuery);
      if (score <= 0) continue;

      if (job.roleType === 'internship') internshipTotal++;
      else if (job.roleType === 'fresher') fresherTotal++;

      if (cleanType !== 'all' && job.roleType !== cleanType) continue;
      matchedBeforeType.push({ job, score });
    }

    matchedBeforeType.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const aNew = a.job.changeStatus === 'new' ? 1 : 0;
      const bNew = b.job.changeStatus === 'new' ? 1 : 0;
      if (bNew !== aNew) return bNew - aNew;
      const aTime = Date.parse(a.job.postedAt || a.job.lastVerifiedAt || 0) || 0;
      const bTime = Date.parse(b.job.postedAt || b.job.lastVerifiedAt || 0) || 0;
      return bTime - aTime;
    });

    const total = matchedBeforeType.length;
    const start = (parsedPage - 1) * parsedLimit;
    const items = matchedBeforeType.slice(start, start + parsedLimit).map(({ job }) => job);

    const hiringMap = new Map();
    for (const { job } of matchedBeforeType) {
      const entry = hiringMap.get(job.companyId) || {
        id: job.companyId,
        name: job.companyName,
        internships: 0,
        freshers: 0,
        total: 0,
      };
      if (job.roleType === 'internship') entry.internships++;
      else entry.freshers++;
      entry.total++;
      hiringMap.set(job.companyId, entry);
    }
    const hiringCompanies = [...hiringMap.values()]
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
      .slice(0, 24);

    return {
      items,
      total,
      page: parsedPage,
      pageSize: parsedLimit,
      counts: {
        all: internshipTotal + fresherTotal,
        internship: internshipTotal,
        fresher: fresherTotal,
      },
      hiringCompanies,
    };
  }

  function queryCompanies({
    q = '',
    filter = 'all',
    sort = 'openings',
    page = 1,
    limit = 60,
  } = {}) {
    const needle = String(q || '').trim().toLowerCase().slice(0, 120);
    const loadAll = String(limit).toLowerCase() === 'all';
    const parsedPage = Math.max(1, Number.parseInt(page, 10) || 1);
    const parsedLimit = loadAll ? companies.length : Math.min(2000, Math.max(1, Number.parseInt(limit, 10) || 60));

    const filtered = [];
    for (const c of companies) {
      if (filter === 'with_openings' && c.activeRoleCount <= 0) continue;
      if (filter === 'monitored' && !c.provider) continue;
      if (filter === 'india' && !c.indiaWatchlist && (c.country || '').toLowerCase() !== 'india') continue;
      if (needle) {
        const hay = `${c.name} ${c.country || ''} ${c.category || ''}`.toLowerCase();
        if (!hay.includes(needle)) continue;
      }
      filtered.push(c);
    }

    filtered.sort((a, b) => {
      if (sort !== 'alpha') {
        if (b.activeRoleCount !== a.activeRoleCount) return b.activeRoleCount - a.activeRoleCount;
        const aProv = a.provider ? 1 : 0;
        const bProv = b.provider ? 1 : 0;
        if (bProv !== aProv) return bProv - aProv;
        const aChecked = a.lastCheckedAt ? 1 : 0;
        const bChecked = b.lastCheckedAt ? 1 : 0;
        if (bChecked !== aChecked) return bChecked - aChecked;
      }
      return a.name.localeCompare(b.name);
    });

    const total = filtered.length;
    const slice = loadAll
      ? filtered
      : filtered.slice((parsedPage - 1) * parsedLimit, parsedPage * parsedLimit);

    return {
      items: slice.map(compactCompany),
      total,
      page: loadAll ? 1 : parsedPage,
      pageSize: loadAll ? total : parsedLimit,
    };
  }

  function getCompany(id) {
    const company = companiesById.get(String(id || ''));
    if (!company) return null;
    const roles = [];
    for (const job of jobsById.values()) {
      if (job.companyId === company.id && job.status === 'active') {
        roles.push(job);
      }
    }
    roles.sort((a, b) => {
      if (a.roleType !== b.roleType) return a.roleType === 'internship' ? -1 : 1;
      const aTime = Date.parse(a.postedAt || a.lastVerifiedAt || 0) || 0;
      const bTime = Date.parse(b.postedAt || b.lastVerifiedAt || 0) || 0;
      return bTime - aTime;
    });
    const logs = activity.filter((entry) => entry.companyId === company.id).slice(0, 15);
    return {
      ...compactCompany(company),
      roles,
      logs,
    };
  }

  function addOrConnectCompany(input = {}) {
    const { name } = normalizeCompanyName(input.name || '');
    const website = input.website ? safeHttps(input.website) : null;
    const rawCareer = input.careerUrl ? safeHttps(input.careerUrl) : null;
    if (input.website && !website) {
      throw Object.assign(new Error('Official website must be a valid HTTPS URL.'), { status: 400 });
    }
    if (input.careerUrl && !rawCareer) {
      throw Object.assign(new Error('Career board URL must be a valid HTTPS URL.'), { status: 400 });
    }
    const board = rawCareer ? identifyCareerBoard(rawCareer) : null;
    if (input.careerUrl && !board) {
      throw Object.assign(
        new Error('Enter a supported Greenhouse, Lever, Ashby, SmartRecruiters, Recruitee, or Workable board URL.'),
        { status: 400 },
      );
    }

    const key = name.toLowerCase();
    let company = companiesByKey.get(key);
    const now = new Date().toISOString();

    if (company) {
      if (website && !company.website) company.website = website;
      if (board) {
        company.provider = board.provider;
        company.boardId = board.boardId;
        company.careersUrl = board.careerUrl;
        company.status = 'pending_sync';
        company.lastError = null;
      }
      company.monitoringEnabled = true;
      company.pollIntervalMinutes = HOURLY_INTERVAL_MINUTES;
      company.nextCheckAt = now;
      pushActivity('updated', company, board ? `Connected ${board.provider} feed for hourly monitoring` : 'Queued for hourly check');
      schedulePersist();
      return compactCompany(company);
    }

    company = {
      id: slugId(name, companies.length + 1),
      name,
      country: typeof input.country === 'string' && input.country.trim() ? input.country.trim().slice(0, 80) : null,
      website,
      careersUrl: board?.careerUrl || rawCareer || null,
      provider: board?.provider || null,
      boardId: board?.boardId || null,
      indiaWatchlist: false,
      category: null,
      pollIntervalMinutes: HOURLY_INTERVAL_MINUTES,
      monitoringEnabled: true,
      status: board ? 'pending_sync' : 'queued_hourly',
      lastCheckedAt: null,
      lastSuccessfulAt: null,
      nextCheckAt: now,
      failureCount: 0,
      lastError: null,
      internshipCount: 0,
      fresherCount: 0,
      activeRoleCount: 0,
    };

    companiesByKey.set(key, company);
    companiesById.set(company.id, company);
    companies.push(company);
    pushActivity('added', company, 'Added to hourly monitoring');
    schedulePersist();
    return compactCompany(company);
  }

  function reconcileCompanyJobs(companyId, rawRecords, checkedAt = new Date().toISOString()) {
    const company = companiesById.get(companyId);
    if (!company) return null;

    const existingForCompany = new Map();
    for (const job of jobsById.values()) {
      if (job.companyId === companyId) existingForCompany.set(job.externalId, job);
    }

    const nextIds = new Set();
    let added = 0;
    let updated = 0;
    let closed = 0;

    for (const rec of rawRecords) {
      const roleType = classifyEarlyCareerRole(rec);
      if (!roleType) continue;
      if (rec.status && rec.status !== 'active') continue;

      const externalId = String(rec.external_job_id);
      const id = `${companyId}:${externalId}`;
      nextIds.add(externalId);
      const prev = existingForCompany.get(externalId);

      const description = rec.description ? String(rec.description).slice(0, 12_000) : null;
      const nextJob = {
        id,
        companyId,
        companyName: company.name,
        companyWebsite: company.website,
        externalId,
        title: rec.title,
        normalizedTitle: rec.title.toLowerCase(),
        roleType,
        jobType: rec.job_type,
        employmentType: rec.employment_type,
        experienceLevel: rec.experience_level,
        experienceMinYears: rec.experience_min_years,
        experienceMaxYears: rec.experience_max_years,
        experienceText: rec.experience_text,
        category: rec.job_category,
        workMode: rec.work_mode || 'unknown',
        location: rec.location_text || [rec.city, rec.state, rec.country].filter(Boolean).join(', ') || 'Not specified',
        country: rec.country || company.country || null,
        salaryText: rec.salary_text || null,
        graduationYear: rec.graduation_year || null,
        postedAt: rec.posted_at || null,
        deadline: rec.application_deadline || null,
        applyUrl: rec.application_url,
        sourcePlatform: company.provider,
        description,
        status: 'active',
        firstSeenAt: prev?.firstSeenAt || checkedAt,
        lastVerifiedAt: checkedAt,
        changeStatus: null,
      };

      if (!prev) {
        nextJob.changeStatus = 'new';
        added++;
      } else {
        const changed = prev.title !== nextJob.title || prev.location !== nextJob.location || prev.applyUrl !== nextJob.applyUrl;
        if (changed) {
          nextJob.changeStatus = 'updated';
          updated++;
        } else if (prev.changeStatus === 'new' && Date.parse(checkedAt) - Date.parse(nextJob.firstSeenAt) < DAY_MS) {
          nextJob.changeStatus = 'new';
        }
      }
      jobsById.set(id, nextJob);
    }

    for (const [extId, prev] of existingForCompany.entries()) {
      if (!nextIds.has(extId) && prev.status === 'active') {
        jobsById.delete(prev.id);
        closed++;
      }
    }

    company.status = 'monitored';
    company.lastCheckedAt = checkedAt;
    company.lastSuccessfulAt = checkedAt;
    company.nextCheckAt = new Date(Date.parse(checkedAt) + HOURLY_INTERVAL_MINUTES * 60_000).toISOString();
    company.failureCount = 0;
    company.lastError = null;
    lastBoardSyncAt = checkedAt;
    recomputeCompanyCounts(companyId);

    const summary = `${company.internshipCount} internship${company.internshipCount === 1 ? '' : 's'}, ${company.fresherCount} fresher role${company.fresherCount === 1 ? '' : 's'}`;
    pushActivity('sync', company, `Hourly sync complete · ${summary}${added ? ` (+${added} new)` : ''}`);
    schedulePersist();
    return { active: company.activeRoleCount, internships: company.internshipCount, freshers: company.fresherCount, added, updated, closed };
  }

  function recordCompanyCheckFailure(companyId, message, retryAfterMs = 0, checkedAt = new Date().toISOString()) {
    const company = companiesById.get(companyId);
    if (!company) return;
    company.failureCount = (company.failureCount || 0) + 1;
    const backoffMinutes = Math.min(HOURLY_INTERVAL_MINUTES, 5 * 2 ** Math.min(4, company.failureCount - 1));
    const waitMs = Math.max(backoffMinutes * 60_000, Number.isFinite(retryAfterMs) ? retryAfterMs : 0);
    company.lastCheckedAt = checkedAt;
    company.nextCheckAt = new Date(Date.parse(checkedAt) + waitMs).toISOString();
    company.status = 'sync_failed';
    company.lastError = String(message || 'Could not synchronize feed.').slice(0, 300);
    pushActivity('failure', company, company.lastError);
    schedulePersist();
  }

  function recordDiscoveryResult(companyId, result, checkedAt = new Date().toISOString()) {
    const company = companiesById.get(companyId);
    if (!company) return;
    company.lastCheckedAt = checkedAt;
    if (result?.website && !company.website) {
      company.website = safeHttps(result.website) || company.website;
    }
    if (result?.careers_url) {
      company.careersUrl = safeHttps(result.careers_url) || company.careersUrl;
    }
    if (result?.source) {
      company.provider = result.source.provider;
      company.boardId = result.source.boardId;
      company.careersUrl = result.source.careerUrl;
      company.status = 'pending_sync';
      company.nextCheckAt = checkedAt;
      company.lastError = null;
      pushActivity('discovered', company, `Detected ${result.source.provider} board (${result.source.boardId})`);
    } else if (result?.status === 'unsupported') {
      company.status = 'careers_portal';
      company.nextCheckAt = new Date(Date.parse(checkedAt) + HOURLY_INTERVAL_MINUTES * 60_000).toISOString();
      company.lastError = null;
    } else {
      company.status = 'checked';
      company.nextCheckAt = new Date(Date.parse(checkedAt) + HOURLY_INTERVAL_MINUTES * 60_000).toISOString();
      company.lastError = null;
    }
    schedulePersist();
  }

  function dueBoardCompanies(nowMs = Date.now(), limit = 4) {
    const due = [];
    for (const c of companies) {
      if (!c.monitoringEnabled || !c.provider || !c.boardId) continue;
      if (!c.nextCheckAt || Date.parse(c.nextCheckAt) <= nowMs) {
        due.push(c);
      }
    }
    due.sort((a, b) => {
      const aNext = a.nextCheckAt ? Date.parse(a.nextCheckAt) : 0;
      const bNext = b.nextCheckAt ? Date.parse(b.nextCheckAt) : 0;
      return aNext - bNext;
    });
    return due.slice(0, limit);
  }

  function dueDiscoveryCompanies(nowMs = Date.now(), limit = 6) {
    const due = [];
    for (const c of companies) {
      if (!c.monitoringEnabled || c.provider || !c.website) continue;
      if (!c.nextCheckAt || Date.parse(c.nextCheckAt) <= nowMs) {
        due.push(c);
      }
    }
    due.sort((a, b) => {
      const aChecked = a.lastCheckedAt ? Date.parse(a.lastCheckedAt) : 0;
      const bChecked = b.lastCheckedAt ? Date.parse(b.lastCheckedAt) : 0;
      if (aChecked !== bChecked) return aChecked - bChecked;
      const aIndia = a.indiaWatchlist ? 1 : 0;
      const bIndia = b.indiaWatchlist ? 1 : 0;
      if (bIndia !== aIndia) return bIndia - aIndia;
      return a.name.localeCompare(b.name);
    });
    return due.slice(0, limit);
  }

  function triggerBoardRefreshAll(nowIso = new Date().toISOString()) {
    let count = 0;
    for (const c of companies) {
      if (c.provider && c.monitoringEnabled) {
        c.nextCheckAt = nowIso;
        count++;
      }
    }
    schedulePersist();
    return count;
  }

  function setMonitoringEnabled(enabled) {
    monitoringEnabled = Boolean(enabled);
    pushActivity('monitor', null, monitoringEnabled ? 'Hourly monitoring enabled' : 'Hourly monitoring paused');
    schedulePersist();
    return monitoringEnabled;
  }

  function setActiveCheckCompany(name) {
    activeCheckCompany = name || null;
  }

  return {
    get companies() {
      return companies;
    },
    getCompanyRecord(id) {
      return companiesById.get(String(id || '')) || null;
    },
    getStatus,
    queryRoles,
    queryCompanies,
    getCompany,
    addOrConnectCompany,
    reconcileCompanyJobs,
    recordCompanyCheckFailure,
    recordDiscoveryResult,
    dueBoardCompanies,
    dueDiscoveryCompanies,
    triggerBoardRefreshAll,
    setMonitoringEnabled,
    setActiveCheckCompany,
    flush,
  };
}
