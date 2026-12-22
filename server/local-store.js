import { attachCareerLeads } from './career-leads.js';
import { identifyExtraBoard } from './extra-careers.js';
import { indiaLocation } from './india.js';
import { createCheckHistory } from './check-history.js';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { classifyEarlyCareerRole, scoreRoleMatch } from '../shared/early-career.js';
import { identifyWorkdayBoard } from './workday.js';
import { identifyCareerBoard as identifyStandardBoard, identifyCareerProvider, parseCareerHttps } from './ats-connectors.js';
import { normalizeCompanyName } from './company-discovery.js';

export const POLL_INTERVAL_MINUTES = 1;
const POLL_MS = POLL_INTERVAL_MINUTES * 60_000;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

function identifyCareerBoard(url) {
  return identifyStandardBoard(url) || identifyWorkdayBoard(url) || identifyExtraBoard(url);
}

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

// A recruiting platform root or social profile is not an employer site.
function employerSite(value) {
  const url = safeHttps(value);
  if (!url || identifyCareerProvider(url) || identifyExtraBoard(url)) return null;
  const host = new URL(url).hostname;
  return /(^|\.)(linkedin\.com|outscal\.com|bit\.ly|linktr\.ee|docs\.google\.com|facebook\.com|instagram\.com|twitter\.com|x\.com|jobvite\.com|join\.com|expertia\.ai)$/.test(host) ? null : url;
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
    const listed = safeHttps(parsed.website);
    const direct = listed && identifyCareerBoard(listed);
    const brand = value => value.toLowerCase().replace(/[^a-z0-9]/g, '');
    const matched = direct && brand(direct.boardId) === brand(name) ? direct.careerUrl : null;
    const careerUrl = safeHttps(seed?.careerUrl || parsed.careerUrl || matched);
    const identified = careerUrl ? identifyCareerBoard(careerUrl) : null;
    const provider = seed?.provider || identified?.provider || null;
    const boardId = seed?.boardId || identified?.boardId || null;
    const resolvedCareerUrl = identified?.careerUrl || careerUrl || null;

    list.push({
      id: slugId(name, seq++),
      name,
      country: parsed.country || (parsed.indiaWatchlist ? 'India' : null),
      website: employerSite(listed) || seed?.website || null,
      careersUrl: resolvedCareerUrl,
      provider,
      boardId,
      indiaWatchlist: Boolean(parsed.indiaWatchlist),
      category: parsed.category || null,
      pollIntervalMinutes: POLL_INTERVAL_MINUTES,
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
    if (!Array.isArray(saved.companies) || !Array.isArray(saved.jobs)) throw new Error('Invalid local monitor state.');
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
          const savedWebsite = employerSite(savedCompany.website);
          const rootHost = value => new URL(value).hostname.replace(/^www\./, '');
          if (!existing.website || (savedWebsite && (savedCompany.recoveredWebsite || rootHost(existing.website) === rootHost(savedWebsite)))) {
            existing.recoveredWebsite = Boolean(savedCompany.recoveredWebsite);
            existing.website = savedWebsite || existing.website;
          }
          const replacement = savedCompany.replacedBoard && identifyCareerBoard(savedCompany.careersUrl);
          if (replacement && replacement.boardId === savedCompany.boardId && replacement.provider === savedCompany.provider) {
            existing.replacedBoard = true;
            existing.provider = replacement.provider;
            existing.boardId = replacement.boardId;
            existing.careersUrl = replacement.careerUrl;
          } else if (!existing.provider && savedCompany.provider && savedCompany.boardId && identifyCareerBoard(savedCompany.careersUrl)) {
            existing.provider = savedCompany.provider;
            existing.boardId = savedCompany.boardId;
            existing.careersUrl = safeHttps(savedCompany.careersUrl) || existing.careersUrl;
          } else if (!existing.careersUrl && savedCompany.careersUrl) {
            existing.careersUrl = safeHttps(savedCompany.careersUrl);
          }
          existing.monitoringEnabled = savedCompany.monitoringEnabled !== false;
          existing.pollIntervalMinutes = POLL_INTERVAL_MINUTES;
          existing.status = savedCompany.status || existing.status;
          existing.lastLeadAttempt = savedCompany.lastLeadAttempt;
          existing.lastCheckedAt = savedCompany.lastCheckedAt || null;
          existing.lastSuccessfulAt = savedCompany.lastSuccessfulAt || null;
          existing.lastCheckPartial = savedCompany.lastCheckPartial;
          existing.nextCheckAt = savedCompany.nextCheckAt || null;
          existing.failureCount = Number(savedCompany.failureCount) || 0;
          existing.lastError = savedCompany.lastError || null;
          existing.structuredCareers = !existing.provider && Boolean(savedCompany.structuredCareers);
          existing.pageHash = savedCompany.pageHash || null;
          existing.pageChangedAt = savedCompany.pageChangedAt || null;
          if (!existing.provider && savedCompany.provider && !identifyCareerBoard(savedCompany.careersUrl)) {
            existing.status = 'checked';
            existing.careersUrl = null;
            existing.nextCheckAt = null;
          }
          if (existing.provider && (!savedCompany.provider || existing.careersUrl !== savedCompany.careersUrl)) {
            existing.status = 'pending_sync';
            existing.nextCheckAt = existing.lastSuccessfulAt = existing.lastError = null;
            existing.failureCount = 0;
          }
        } else {
          const custom = {
            ...savedCompany,
            pollIntervalMinutes: POLL_INTERVAL_MINUTES,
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
    // Old global checks cannot attest to this installation's India-specific pass.
    if (saved.locationScope !== 'India') {
      for (const company of companies) {
        company.lastSuccessfulAt = null;
        company.lastCheckPartial = undefined;
        if (company.status === 'monitored') company.status = 'pending_sync';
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
        const location = indiaLocation(job);
        if (!roleType || !location) continue;
        jobsById.set(job.id, { ...job, roleType, location, country: 'India' });
      }
    }
  } catch (error) {
    // Never overwrite an unreadable state file with a fresh directory.
    if (error.code !== 'ENOENT') throw error;
  }

  attachCareerLeads(companies, dataDir);
  // Every enabled company gets a real due time, including the first pass.
  const startup = new Date().toISOString();
  for (const c of companies) {
    if (!Number.isFinite(Date.parse(c.nextCheckAt))) c.nextCheckAt = startup;
    if (c.status !== 'sync_failed' && c.lastCheckedAt) {
      const due = Date.parse(c.lastCheckedAt) + POLL_MS;
      if (due < Date.parse(c.nextCheckAt)) c.nextCheckAt = new Date(due).toISOString();
    }
  }

  const checkHistory = createCheckHistory();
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
      version: 3,
      locationScope: "India",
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
        replacedBoard: c.replacedBoard,
        recoveredWebsite: c.recoveredWebsite,
        indiaWatchlist: c.indiaWatchlist,
        category: c.category,
        monitoringEnabled: c.monitoringEnabled,
        status: c.status,
        lastCheckedAt: c.lastCheckedAt,
        lastLeadAttempt: c.lastLeadAttempt,
        lastSuccessfulAt: c.lastSuccessfulAt,
        lastCheckPartial: c.lastCheckPartial,
        nextCheckAt: c.nextCheckAt,
        failureCount: c.failureCount,
        lastError: c.lastError,
        structuredCareers: c.structuredCareers || false,
        pageHash: c.pageHash,
        pageChangedAt: c.pageChangedAt,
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
    }, 90_000);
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
      careersUrl: company.officialPage || company.careersUrl,
      evidenceUrl: company.evidenceUrl || null,
      provider: company.provider,
      indiaWatchlist: company.indiaWatchlist,
      category: company.category,
      pollIntervalMinutes: company.pollIntervalMinutes,
      monitoringEnabled: company.monitoringEnabled,
      status: company.status,
      lastCheckedAt: company.lastCheckedAt,
      lastSuccessfulAt: company.lastSuccessfulAt,
      lastCheckPartial: company.lastCheckPartial,
      nextCheckAt: company.nextCheckAt,
      lastError: company.lastError,
      structuredCareers: company.structuredCareers || false,
      pageChangedAt: company.pageChangedAt || null,
      pageWatched: Boolean(company.pageHash),
      internshipCount: company.internshipCount,
      fresherCount: company.fresherCount,
      activeRoleCount: company.activeRoleCount,
    };
  }

  function getStatus() {
    expireDeadlines();
    const now = Date.now();
    const hourAgo = now - HOUR_MS;
    let monitoredBoardsCount = 0;
    let checkedLastHourCount = 0;
    let attemptedLastMinute = 0;
    let successfulLastMinute = 0;
    let successfulLastHour = 0;
    let partialLastMinute = 0;
    let partialLastHour = 0;
    let discoveredPortalsCount = 0;
    let companiesWithOpenings = 0;
    let nextBoardSyncAt = null;
    let structuredCount = 0;

    const coverage = { scheduled: 0, pending: 0, current: 0, overdue: 0, failed: 0, pageOnly: 0, unresolved: 0, disabled: 0 };
    let websiteCount = 0;

    for (const company of companies) {
      if (company.website) websiteCount++;
      if (company.structuredCareers) structuredCount++;
      if (company.monitoringEnabled) {
        coverage.scheduled++;
        const checked = Date.parse(company.lastCheckedAt);
        const verified = Date.parse(company.lastSuccessfulAt);
        if (checked > now - POLL_MS && checked <= now) attemptedLastMinute++;
        if (verified > hourAgo && verified <= now) {
          successfulLastHour++;
          if (company.lastCheckPartial) partialLastHour++;
        }
        if (verified > now - POLL_MS && verified <= now) {
          successfulLastMinute++;
          if (company.lastCheckPartial) partialLastMinute++;
        }
        if (company.status === 'sync_failed') coverage.failed++;
        else if (company.status === 'monitored' && company.lastSuccessfulAt) {
          if (verified > now - POLL_MS && verified <= now) coverage.current++;
          else coverage.overdue++;
        } else if (company.status === 'careers_portal' && company.pageHash) coverage.pageOnly++;
        else if (company.status === 'pending_sync' || !company.lastCheckedAt) coverage.pending++;
        else coverage.unresolved++;
      } else coverage.disabled++;
      if (company.provider) monitoredBoardsCount++;
      if (company.provider || company.structuredCareers) {
        if (company.nextCheckAt && (!nextBoardSyncAt || company.nextCheckAt < nextBoardSyncAt)) {
          nextBoardSyncAt = company.nextCheckAt;
        }
      }
      if (company.careersUrl || company.officialPage) discoveredPortalsCount++;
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
      intervalMinutes: POLL_INTERVAL_MINUTES,
      locationScope: 'India',
      totalCompanies: companies.length,
      monitoredBoardsCount,
      structuredCount,
      verifiedCount: coverage.current,
      checks: { attemptedLastMinute, successfulLastMinute, partialLastMinute, successfulLastHour, partialLastHour, ...checkHistory.summary(now) },
      coverage,
      websiteCount,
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

  function expireDeadlines(now = Date.now()) {
    const affected = new Set();
    for (const job of jobsById.values()) {
      const source = companiesById.get(job.companyId);
      if (job.status === 'active' && source?.status === 'sync_failed' && Date.parse(job.lastVerifiedAt) < now - 6 * HOUR_MS) {
        job.status = 'unconfirmed';
        affected.add(job.companyId);
      }
      if ((job.status === 'active' || job.status === 'unconfirmed') && job.deadline && Date.parse(job.deadline) <= now) {
        job.status = 'expired';
        affected.add(job.companyId);
      }
    }
    for (const id of affected) recomputeCompanyCounts(id);
    if (affected.size) schedulePersist();
  }

  function queryRoles({
    q = '',
    roleType = 'all',
    companyId = '',
    workMode = 'all',
    country = '',
    status = 'active',
    group = '',
    page = 1,
    limit = 24,
  } = {}) {
    expireDeadlines();
    const cleanQuery = String(q || '').trim().slice(0, 160);
    const cleanType = ['internship', 'fresher'].includes(roleType) ? roleType : 'all';
    const cleanMode = ['remote', 'hybrid', 'onsite'].includes(workMode) ? workMode : 'all';
    const cleanCountry = String(country || '').trim().toLowerCase();
    const requestedStatus = status === 'closed' ? 'closed' : 'active';
    const parsedPage = Math.max(1, Number.parseInt(page, 10) || 1);
    const parsedLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 24));

    const matchedBeforeType = [];
    let internshipTotal = 0;
    let fresherTotal = 0;

    for (const job of jobsById.values()) {
      if (requestedStatus === 'closed' ? !['closed', 'expired'].includes(job.status) : job.status !== 'active') continue;
      if (companyId && job.companyId !== companyId) continue;
      if (cleanCountry && !['india','in','ind'].includes(cleanCountry)) continue;
      if (cleanMode !== 'all' && job.workMode !== cleanMode) continue;

      const score = scoreRoleMatch(group === 'company' ? { ...job, description: '' } : job, cleanQuery);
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
    if (group === 'company') {
      const groups = new Map();
      for (const { job } of matchedBeforeType) {
        const company = companiesById.get(job.companyId);
        if (!company) continue;
        if (!groups.has(company.id)) groups.set(company.id, { ...compactCompany(company), roles: [] });
        const { id, title, roleType, location, deadline, applyUrl, lastVerifiedAt, firstSeenAt } = job;
        groups.get(company.id).roles.push({ id, title, roleType, location, deadline, applyUrl, lastVerifiedAt, firstSeenAt });
      }
      const items = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
      return {
        items: items.slice((parsedPage - 1) * parsedLimit, parsedPage * parsedLimit),
        total: items.length, roleTotal: total, page: parsedPage, pageSize: parsedLimit,
      };
    }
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
    includeRoles = 'no',
    page = 1,
    limit = 60,
  } = {}) {
    expireDeadlines();
    const needle = String(q || '').trim().toLowerCase().slice(0, 120);
    const loadAll = String(limit).toLowerCase() === 'all';
    const parsedPage = Math.max(1, Number.parseInt(page, 10) || 1);
    const parsedLimit = loadAll ? companies.length : Math.min(2000, Math.max(1, Number.parseInt(limit, 10) || 60));

    const filtered = [];
    for (const c of companies) {
      if (filter === 'with_openings' && c.activeRoleCount <= 0) continue;
      if (filter === 'monitored' && (c.status !== 'monitored' || !c.lastSuccessfulAt || Date.parse(c.lastSuccessfulAt) < Date.now() - POLL_MS)) continue;
      // India is the scope of the entire directory, including foreign employers
      // and companies without openings. Only with_openings filters empty rows.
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

    const items = slice.map(compactCompany);
    if (includeRoles === 'yes') {
      const rows = new Map(items.map(item => {
        item.roles = [];
        return [item.id, item];
      }));
      for (const job of jobsById.values()) {
        const row = rows.get(job.companyId);
        if (!row || job.status !== 'active') continue;
        const { id, title, roleType, location, country, workMode, deadline, applyUrl } = job;
        row.roles.push({ id, title, roleType, location, country, workMode, deadline, applyUrl });
      }
    }
    return {
      items,
      total,
      page: loadAll ? 1 : parsedPage,
      pageSize: loadAll ? total : parsedLimit,
    };
  }

  function getCompany(id) {
    expireDeadlines();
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
        new Error('Enter a supported Greenhouse, Lever, Ashby, SmartRecruiters, Recruitee, Workday, or Workable board URL.'),
        { status: 400 },
      );
    }

    const key = name.toLowerCase();
    let company = companiesByKey.get(key);
    const now = new Date().toISOString();

    if (company) {
      if (website && !company.website) company.website = website;
      if (board) {
        company.replacedBoard = true;
        company.structuredCareers = false;
        company.provider = board.provider;
        company.boardId = board.boardId;
        company.careersUrl = board.careerUrl;
        company.status = 'pending_sync';
        company.lastError = null;
      }
      company.monitoringEnabled = true;
      company.pollIntervalMinutes = POLL_INTERVAL_MINUTES;
      company.nextCheckAt = now;
      pushActivity('updated', company, board ? `Connected ${board.provider} feed for minute-based monitoring` : 'Queued for next check');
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
      pollIntervalMinutes: POLL_INTERVAL_MINUTES,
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
    pushActivity('added', company, 'Added to minute-based monitoring');
    schedulePersist();
    return compactCompany(company);
  }

  function reconcileCompanyJobs(companyId, rawRecords, checkedAt = new Date().toISOString(), { complete = true, startedAt } = {}) {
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
      const location = indiaLocation(rec);
      if (!location) continue;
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
        location,
        country: 'India',
        salaryText: rec.salary_text || null,
        graduationYear: rec.graduation_year || null,
        postedAt: rec.posted_at || null,
        deadline: rec.application_deadline || null,
        applyUrl: rec.application_url,
        sourcePlatform: company.provider || 'official website',
        description,
        status: rec.application_deadline && Date.parse(rec.application_deadline) <= Date.parse(checkedAt) ? 'expired' : 'active',
        firstSeenAt: prev?.firstSeenAt || checkedAt,
        lastVerifiedAt: checkedAt,
        changeStatus: null,
      };

      if (!prev) {
        nextJob.changeStatus = 'new';
        added++;
      } else {
        const changed = prev.status !== nextJob.status || prev.title !== nextJob.title || prev.location !== nextJob.location || prev.applyUrl !== nextJob.applyUrl || prev.deadline !== nextJob.deadline;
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
        if (!complete) {
          // A page or partial feed cannot prove a closure. Hide missing rows until reconfirmed.
          prev.status = 'unconfirmed';
          continue;
        }
        prev.status = 'closed';
        prev.closedAt = checkedAt;
        prev.changeStatus = 'closed';
        closed++;
      }
    }

    company.status = 'monitored';
    company.structuredCareers = !company.provider;
    company.lastCheckedAt = checkedAt;
    checkHistory.record(companyId, Date.parse(checkedAt), true);
    company.lastSuccessfulAt = checkedAt;
    company.lastCheckPartial = !complete;
    // Aim for successive starts one minute apart, skipping any missed slots.
    const finished = Date.parse(checkedAt);
    const start = Number.isFinite(startedAt) && startedAt <= finished ? startedAt : finished;
    const periods = 1 + Math.floor((finished - start) / POLL_MS);
    company.nextCheckAt = new Date(start + periods * POLL_MS).toISOString();
    company.failureCount = 0;
    company.lastError = null;
    lastBoardSyncAt = checkedAt;
    recomputeCompanyCounts(companyId);

    const summary = `${company.internshipCount} internship${company.internshipCount === 1 ? '' : 's'}, ${company.fresherCount} fresher role${company.fresherCount === 1 ? '' : 's'}`;
    pushActivity('sync', company, `Job sync complete · ${summary}${added ? ` (+${added} new)` : ''}`);
    schedulePersist();
    return { active: company.activeRoleCount, internships: company.internshipCount, freshers: company.fresherCount, added, updated, closed };
  }

  function recordCompanyCheckFailure(companyId, message, retryAfterMs = 0, checkedAt = new Date().toISOString()) {
    const company = companiesById.get(companyId);
    if (!company) return;
    checkHistory.record(companyId, Date.parse(checkedAt), false);
    company.failureCount = (company.failureCount || 0) + 1;
    // Retry a temporary connection failure quickly. Leave persistent missing
    // boards and access restrictions on the slower discovery schedule.
    const transient = /timeout|timed out|fetch failed|ECONNRESET|EAI_AGAIN|ETIMEDOUT|HTTP 5\d\d/i.test(message);
    const backoffMinutes = Math.min(60, (transient ? 1 : 5) * 2 ** Math.min(6, company.failureCount - 1));
    const waitMs = Math.max(backoffMinutes * 60_000, Number.isFinite(retryAfterMs) ? retryAfterMs : 0);
    company.lastCheckedAt = checkedAt;
    company.nextCheckAt = new Date(Math.min(Date.parse(checkedAt) + waitMs, 8.64e15)).toISOString();
    company.status = 'sync_failed';
    company.lastError = String(message || 'Could not synchronize feed.').slice(0, 300);
    pushActivity('failure', company, company.lastError);
    schedulePersist();
  }

  function recordDiscoveryResult(companyId, result, checkedAt = new Date().toISOString()) {
    const company = companiesById.get(companyId);
    if (!company) return;
    company.lastCheckedAt = checkedAt;
    checkHistory.record(companyId, Date.parse(checkedAt), false);
    if (company.structuredCareers && !result?.source) {
      // A lost structured source is not evidence of closure or continued availability.
      for (const job of jobsById.values()) {
        if (job.companyId === companyId && job.status === 'active') job.status = 'unconfirmed';
      }
      recomputeCompanyCounts(companyId);
    }
    if (result?.pageHash) {
      if (company.pageHash && company.pageHash !== result.pageHash) {
        company.pageChangedAt = checkedAt;
        pushActivity('page_changed', company, 'Career page changed');
      }
      company.pageHash = result.pageHash;
    }
    if (result?.website && (!company.website || result.recoveredWebsite || company.lastError?.includes('ENOTFOUND'))) {
      const website = employerSite(result.website);
      if (website) {
        company.website = website;
        if (result.recoveredWebsite) company.recoveredWebsite = true;
      }
    }
    if (result?.careers_url && !result.source) {
      company.careersUrl = safeHttps(result.careers_url) || company.careersUrl;
    }
    company.failureCount = 0;
    company.structuredCareers = false;
    if (result?.source) {
      const owner = companies.find(c => c.id !== company.id && c.provider === result.source.provider &&
        c.boardId?.toLowerCase() === result.source.boardId.toLowerCase());
      if (owner) {
        company.status = company.provider ? 'sync_failed' : 'checked';
        company.lastError = 'This board is already linked to ' + owner.name;
        company.nextCheckAt = new Date(Date.parse(checkedAt) + POLL_MS).toISOString();
        schedulePersist();
        return;
      }
      if (company.provider) {
        company.replacedBoard = true;
        company.lastSuccessfulAt = null;
      }
      company.provider = result.source.provider;
      company.boardId = result.source.boardId;
      company.careersUrl = result.source.careerUrl;
      company.status = 'pending_sync';
      company.nextCheckAt = checkedAt;
      company.lastError = null;
      pushActivity('discovered', company, `Detected ${result.source.provider} board (${result.source.boardId})`);
    } else if (result?.status === 'unsupported') {
      company.status = 'careers_portal';
      if (!result.pageHash) company.pageHash = null;
      company.nextCheckAt = new Date(Date.parse(checkedAt) + POLL_MS).toISOString();
      company.lastError = null;
    } else {
      company.status = 'checked';
      company.nextCheckAt = new Date(Date.parse(checkedAt) + POLL_MS).toISOString();
      company.lastError = result?.message || 'No verified job source yet.';
    }
    schedulePersist();
  }

  // Known feeds and structured pages have reserved capacity independent of discovery.
  function dueCompanies(feeds, nowMs, limit, busy) {
    const due = [];
    for (const c of companies) {
      if (!c.monitoringEnabled || busy?.has(c.id)) continue;
      if (Boolean((c.provider && c.boardId) || c.structuredCareers) !== feeds) continue;
      if (!c.nextCheckAt || Date.parse(c.nextCheckAt) <= nowMs) due.push(c);
    }
    // Promote current India employers within the due queue. The bounded
    // offset lets older work catch up, and never advances a future retry.
    const priority = new Map(due.map(c => [
      c.id, (Date.parse(c.nextCheckAt) || 0) - (c.activeRoleCount ? 2 * POLL_MS : c.indiaWatchlist ? POLL_MS : 0),
    ]));
    due.sort((a, b) => priority.get(a.id) - priority.get(b.id));
    if (!feeds && due.length > limit) {
      // Alternate confirmed careers pages with leads needing discovery. Neither
      // group has to wait for the other to finish a full directory pass.
      const pages = [], leads = [], candidates = [];
      for (const c of due) {
        if (c.officialPage || c.boardLead || c.pageLead) candidates.push(c);
        else if (c.status === 'careers_portal' && c.pageHash) pages.push(c);
        else leads.push(c);
        if (pages.length >= limit && leads.length >= limit && candidates.length >= limit) break;
      }
      const selected = [];
      for (let i = 0; selected.length < limit && i < due.length; i++) {
        if (candidates[i]) selected.push(candidates[i]);
        if (leads[i] && selected.length < limit) selected.push(leads[i]);
        if (pages[i] && selected.length < limit) selected.push(pages[i]);
      }
      return selected;
    }
    return due.slice(0, limit);
  }

  function dueBoardCompanies(now = Date.now(), limit = 4, busy) {
    return dueCompanies(true, now, limit, busy);
  }

  function dueDiscoveryCompanies(now = Date.now(), limit = 6, busy) {
    return dueCompanies(false, now, limit, busy);
  }

  function triggerBoardRefreshAll(nowIso = new Date().toISOString()) {
    let count = 0;
    for (const c of companies) {
      if ((c.provider || c.structuredCareers) && c.monitoringEnabled &&
          !(c.status === 'sync_failed' && c.nextCheckAt > nowIso)) {
        c.nextCheckAt = nowIso;
        count++;
      }
    }
    schedulePersist();
    return count;
  }

  function setMonitoringEnabled(enabled) {
    monitoringEnabled = Boolean(enabled);
    pushActivity('monitor', null, monitoringEnabled ? 'Monitoring enabled' : 'Monitoring paused');
    schedulePersist();
    return monitoringEnabled;
  }

  function setActiveCheckCompany(name) {
    activeCheckCompany = name || null;
  }

  return {
    get monitoringEnabled() { return monitoringEnabled; },
    get companies() {
      return companies;
    },
    getCompanyRecord(id) {
      return companiesById.get(String(id || '')) || null;
    },
    getStatus,
    coverageReport() {
      const now = Date.now();
      return {
        at: new Date(now).toISOString(),
        ...checkHistory.summary(now),
        rows: companies.map(c => ({
          ...compactCompany(c),
          recent: checkHistory.verifiedIn(c.id, now),
        })),
      };
    },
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
    expireDeadlines,
    setMonitoringEnabled,
    setActiveCheckCompany,
    flush,
  };
}
