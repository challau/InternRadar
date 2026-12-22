import { Router } from 'express';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { checkCompanyNow } from './local-monitor.js';

const gzipAsync = promisify(gzip);

export function createLocalApiRouter({ store, monitor }) {
  const router = Router();
  const inFlightChecks = new Map();
  const check = id => monitor?.check ? monitor.check(id) : checkCompanyNow(store, id);

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/health', (_req, res) => {
    const status = store.getStatus();
    res.json({
      ok: true,
      storage: 'local-json',
      companies: status.totalCompanies,
      roles: status.totalRoles,
      locationScope: status.locationScope,
      intervalMinutes: status.intervalMinutes,
    });
  });

  router.get('/status', (_req, res) => {
    res.json({ ...store.getStatus(), worker: monitor?.status?.() || null });
  });

  router.get('/coverage.csv', (_req, res) => {
    const { at, minutes, rows } = store.coverageReport();
    const cell = value => {
      const text = String(value ?? '');
      // Employer names and remote error messages can contain spreadsheet formulas.
      const safe = /^\s*[=+@-]/.test(text) ? "'" + text : text;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    const headings = ['Company', 'ID', 'Snapshot UTC', 'Job check in past 60s',
      ...minutes.map(m => 'Job check in minute ending ' + m.end),
      'Latest outcome', 'Last attempt UTC', 'Last job check UTC', 'Last check scope',
      'Next eligible UTC', 'Provider', 'Careers', 'Website', 'Last error', 'Scope', 'India internships', 'India fresher roles', 'Official reference'];
    const lines = rows.map(c => [
      c.name, c.id, at, Date.parse(c.lastSuccessfulAt) > Date.parse(at) - 60_000 &&
        Date.parse(c.lastSuccessfulAt) <= Date.parse(at), ...c.recent,
      c.status, c.lastCheckedAt, c.lastSuccessfulAt,
      c.lastCheckPartial == null ? '' : c.lastCheckPartial ? 'Partial' : 'Full',
      c.nextCheckAt, c.provider, c.careersUrl, c.website, c.lastError, 'India', c.internshipCount, c.fresherCount, c.evidenceUrl,
    ]);
    res.attachment('internradar-coverage.csv').type('text/csv')
      .send([headings, ...lines].map(line => line.map(cell).join(',')).join('\r\n'));
  });

  router.get('/roles', (req, res) => {
    res.json(store.queryRoles(req.query));
  });

  router.get('/companies', async (req, res, next) => {
    try {
      const payload = store.queryCompanies(req.query);
      if (String(req.query.limit).toLowerCase() === 'all' && /\bgzip\b/i.test(req.get('accept-encoding') || '')) {
        const compressed = await gzipAsync(Buffer.from(JSON.stringify(payload)));
        res.set({
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Encoding': 'gzip',
          Vary: 'Accept-Encoding',
        });
        return res.send(compressed);
      }
      res.json(payload);
    } catch (error) {
      next(error);
    }
  });

  router.get('/companies/:id', (req, res) => {
    const company = store.getCompany(req.params.id);
    if (!company) return res.status(404).json({ error: 'Company not found.' });
    res.json(company);
  });

  router.post('/companies', async (req, res, next) => {
    try {
      const added = store.addOrConnectCompany(req.body || {});
      const checked = await check(added.id).catch(() => store.getCompany(added.id));
      res.status(201).json(checked || added);
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      next(error);
    }
  });

  router.post('/companies/:id/check', async (req, res, next) => {
    try {
      const id = String(req.params.id || '');
      if (!store.getCompanyRecord(id)) {
        return res.status(404).json({ error: 'Company not found.' });
      }
      let task = inFlightChecks.get(id);
      if (!task) {
        task = check(id).finally(() => inFlightChecks.delete(id));
        inFlightChecks.set(id, task);
      }
      const updated = await task;
      res.json(updated);
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      next(error);
    }
  });

  router.post('/monitor/toggle', (req, res) => {
    const enabled = typeof req.body?.enabled === 'boolean'
      ? req.body.enabled
      : !store.getStatus().monitoringEnabled;
    store.setMonitoringEnabled(enabled);
    if (enabled) void monitor?.runTick?.();
    res.json({ ...store.getStatus(), worker: monitor?.status?.() || null });
  });

  router.post('/monitor/refresh', (_req, res) => {
    const queued = store.triggerBoardRefreshAll();
    if (!store.getStatus().monitoringEnabled) {
      store.setMonitoringEnabled(true);
    }
    void monitor?.runTick?.();
    res.json({ queued, status: store.getStatus() });
  });

  return router;
}
