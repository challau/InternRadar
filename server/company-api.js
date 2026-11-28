import { Router } from 'express';
import { identifyCareerBoard } from './ats-connectors.js';
import { validateSourceInput } from './verified-monitor.js';
import { apiErrorHandler, databaseError, httpError, rateLimit, requireDatabase } from './http.js';
import {
  companyId, enqueueCompanyDiscovery, exactCompanyMatch, exactILike, loadDirectoryCompany,
  normalizeCompanyName, readDiscovery, registerPendingSource, storedCompanyWebsite
} from './company-discovery.js';

const directoryCols = 'id,name,website,country,careers_url,official_verified_at';
const sourceCols = 'id,company_id,provider,career_url,connection_status,monitoring_enabled,is_verified,last_checked_at,last_successful_at,next_sync_at';
const fail = (message, status) => httpError(status, message);

function text(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function numeric(value, fallback, max) {
  return /^(?:[1-9]\d{0,5})$/.test(value) ? Math.min(Number(value), max) : fallback;
}

function requireResult(result, errorMessage) {
  if (result.error) throw databaseError(result.error, errorMessage);
  return result;
}

export function companyMonitoringStatus(sources) {
  if (!sources.length) return 'discovered';
  const enabled = sources.filter(({ monitoring_enabled }) => monitoring_enabled);
  if (!enabled.length) return 'disabled';
  if (enabled.some(({ is_verified, connection_status }) => is_verified && connection_status === 'connected')) {
    return 'active_monitoring';
  }
  return enabled.some(({ connection_status }) => connection_status === 'failed') ? 'sync_failed' : 'pending_verification';
}

async function sourceRows(client, ids) {
  if (!client || !ids.length) return [];
  const { data } = requireResult(await client.from('company_sources').select(sourceCols)
    .in('company_id', ids).order('id'), 'Could not load career-source status.');
  return data || [];
}

async function directoryPage(client, adminClient, params) {
  const q = text(params.q, 120);
  const country = text(params.country, 80);
  const page = numeric(params.page, 1, 10_000);
  const pageSize = numeric(params.limit, 25, 50);
  const offset = (page - 1) * pageSize;
  let query = client.from('companies').select(directoryCols, { count: 'exact' })
    .order('name').order('id').range(offset, offset + pageSize - 1);
  if (q) query = query.ilike('name', `%${exactILike(q)}%`);
  if (country) query = query.ilike('country', exactILike(country));
  const { data, count } = requireResult(await query, 'Could not load the company directory.');
  const entries = data || [];
  const sources = await sourceRows(adminClient, entries.map(({ id }) => id));
  const byCompany = new Map();
  for (const source of sources) {
    const key = String(source.company_id);
    if (!byCompany.has(key)) byCompany.set(key, []);
    byCompany.get(key).push(source);
  }
  const items = entries.map((company) => ({
    ...company, status: companyMonitoringStatus(byCompany.get(String(company.id)) || [])
  }));
  return { items, total: count || 0, page, pageSize };
}

async function freshJobCount(client, id, type) {
  let query = client.from('jobs').select('id', { count: 'exact', head: true })
    .eq('company_id', id).eq('status', 'active').eq('is_verified', true)
    .gte('last_verified_at', new Date(Date.now() - 7 * 86_400_000).toISOString());
  if (type) query = query.eq('job_type', type);
  const { count } = requireResult(await query, 'Could not load company job counts.');
  return count || 0;
}

async function directoryProfile(publicClient, adminClient, id) {
  const company = await loadDirectoryCompany(publicClient, id);
  if (!company) throw fail('Company record was not found.', 404);
  const [sources, total, internships, fullTime] = await Promise.all([
    sourceRows(adminClient, [id]), freshJobCount(publicClient, id),
    freshJobCount(publicClient, id, 'internship'), freshJobCount(publicClient, id, 'full_time')
  ]);
  const lastSynchronized = sources.map(({ last_successful_at }) => last_successful_at).filter(Boolean).sort().at(-1) || null;
  return { ...company, status: companyMonitoringStatus(sources), sources,
    careers_url: company.careers_url || sources.find(({ is_verified }) => is_verified)?.career_url || null,
    counts: { total, internships, fullTime }, lastSynchronized };
}

async function addCompany(client, input) {
  const { name } = normalizeCompanyName(input.name);
  const website = storedCompanyWebsite(input.website);
  const careers = storedCompanyWebsite(input.careerUrl);
  if ((input.website && !website) || (input.careerUrl && !careers)) {
    throw fail('Website and careers URLs must use a public HTTPS hostname.', 400);
  }
  const detected = careers ? identifyCareerBoard(careers) : null;
  const sourceInput = input.provider
    ? { ...input, careerUrl: careers, boardId: input.boardId || detected?.boardId }
    : detected && { ...detected, pollIntervalMinutes: input.pollIntervalMinutes };
  if (sourceInput) {
    try { validateSourceInput(sourceInput); }
    catch (error) { throw fail(error.message, 400); }
  }
  let company = await exactCompanyMatch(client, name);
  if (!company) {
    const region = text(input.country, 80) || null;
    const saved = await client.from('companies')
      .insert({ name, website, country: region, careers_url: careers }).select(directoryCols).single();
    if (saved.error?.code === '23505') throw fail('A company with this name already exists.', 409);
    company = requireResult(saved, 'Could not add the company to the directory.').data;
  }
  const source = sourceInput ? await registerPendingSource(client, company.id, sourceInput) : null;
  return { company, source };
}

async function scheduleCompany(client, id, action, input) {
  const now = new Date().toISOString();
  const update = action === 'sync'
    ? { next_sync_at: now, updated_at: now }
    : { monitoring_enabled: input.enabled, next_sync_at: input.enabled ? now : null, updated_at: now };
  let query = client.from('company_sources').update(update).eq('company_id', id);
  if (action === 'sync') {
    const cooldown = new Date(Date.parse(now) - 60_000).toISOString();
    query = query.eq('monitoring_enabled', true).or(`last_checked_at.is.null,last_checked_at.lt.${cooldown}`);
  }
  if (input.sourceId !== undefined) query = query.eq('id', companyId(input.sourceId));
  const { data } = requireResult(await query.select(sourceCols), 'Could not update monitoring for this company.');
  if (!data?.length) throw fail(action === 'sync' ? 'No enabled career source is ready for manual synchronization. Sources have a one-minute manual refresh window.' : 'No career source was found for this company.', 409);
  return { sources: data, status: companyMonitoringStatus(data) };
}

export function createCompanyRouter({ publicClient, adminClient, adminOnly, searchJobs }) {
  const router = Router();
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  const directoryClient = () => requireDatabase(publicClient || adminClient);
  const writer = () => requireDatabase(adminClient);
  const list = async (req, res) => res.json(await directoryPage(directoryClient(), adminClient, req.query));
  router.get('/', list);
  router.get('/search', list);
  router.post('/discover', rateLimit(6, 600_000), rateLimit(60, 600_000, () => 'discovery'), async (req, res) => {
    const result = await enqueueCompanyDiscovery(writer(), req.body || {});
    res.status(['queued', 'running'].includes(result.status) ? 202 : 200).json(result);
  });
  router.get('/discovery/:id', async (req, res) => res.json(await readDiscovery(writer(), req.params.id)));
  router.post('/', adminOnly, async (req, res) => res.status(201).json(await addCompany(writer(), req.body || {})));
  router.get('/:id', async (req, res) => res.json(await directoryProfile(directoryClient(), adminClient, companyId(req.params.id))));
  router.get('/:id/jobs', async (req, res) => {
    const id = companyId(req.params.id);
    const client = directoryClient();
    if (!await loadDirectoryCompany(client, id)) throw fail('Company record was not found.', 404);
    res.json(await searchJobs(client, { ...req.query, company_id: id }));
  });
  router.post('/:id/sync', adminOnly, async (req, res) => {
    res.status(202).json(await scheduleCompany(writer(), companyId(req.params.id), 'sync', req.body || {}));
  });
  router.patch('/:id/monitoring', adminOnly, async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') throw fail('Specify whether monitoring should be enabled.', 400);
    res.json(await scheduleCompany(writer(), companyId(req.params.id), 'monitoring', req.body));
  });
  router.get('/:id/logs', adminOnly, async (req, res) => {
    const client = writer();
    const sources = await sourceRows(client, [companyId(req.params.id)]);
    if (!sources.length) return res.json({ items: [] });
    const { data } = requireResult(await client.from('monitoring_logs')
      .select('id,source_id,event_type,message,created_at').in('source_id', sources.map(({ id }) => id))
      .order('created_at', { ascending: false }).limit(100), 'Could not load company synchronization history.');
    res.json({ items: data || [] });
  });
  router.use(apiErrorHandler);
  return router;
}
