import 'dotenv/config';
import express from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apiErrorHandler } from './http.js';
import { createLocalApiRouter } from './local-api.js';
import { startHourlyMonitor } from './local-monitor.js';
import { createLocalStore } from './local-store.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const devMode = process.argv.includes('--dev');

export async function createServerApp({
  dataDir = path.join(root, 'data'),
  statePath = path.join(root, '.radar/state.json'),
  enableMonitor = true,
  deferMonitor = false,
  enableFrontend = true,
} = {}) {
  const store = await createLocalStore({ dataDir, statePath });
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  const monitor = enableMonitor ? startHourlyMonitor(store, { deferMonitor }) : null;
  app.use('/api', createLocalApiRouter({ store, monitor }));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));
  app.use(apiErrorHandler);

  if (enableFrontend) {
    const distClient = path.join(root, 'dist/client');
    const distIndex = path.join(distClient, 'index.html');
    if (!devMode && existsSync(distIndex)) {
      app.use(express.static(distClient));
      app.get('/{*path}', (_req, res) => res.sendFile(distIndex));
    } else {
      const { createServer } = await import('vite');
      const vite = await createServer({ root, server: { middlewareMode: true }, appType: 'spa' });
      app.use(vite.middlewares);
    }
  }

  return { app, store, monitor };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const host = '127.0.0.1';
  const preferredPort = Number(process.env.PORT || 4317);

  // Only start work after acquiring the listening port, avoiding two writers on restart.
  const { app, store, monitor } = await createServerApp({ deferMonitor: true });
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(preferredPort, host, () => resolve(listener));
    listener.once('error', reject);
  });
  monitor.start();
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : preferredPort;

  console.log(`InternRadar running at http://${host}:${port}`);
  console.log(`Loaded ${store.companies.length.toLocaleString()} companies · Local scheduler ready`);

  const shutdown = async () => {
    await monitor?.stop();
    await store.flush();
    server.close();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}
