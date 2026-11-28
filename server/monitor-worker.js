import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runDueSourceSync} from './verified-monitor.js';

export function startMonitorWorker(client, options = {}) {
  if (!client) throw new Error('Server-side Supabase service role is required for monitoring.');
  const pollMilliseconds = Math.max(1000, options.pollMilliseconds || 15_000);
  const batchCount = Math.min(12, Math.max(1, options.batchCount || 6));
  const report = options.logger || console;
  let stopped = false;
  let timer;

  async function tick() {
    let delay = pollMilliseconds;
    try {
      const now = new Date().toISOString();
      const {error} = await client.rpc('expire_radar_deadlines', {p_now:now});
      if (error) throw new Error(`Could not update expired job deadlines: ${error.message}`);
      if ((await options.beforeTick?.()) !== false) {
        for (let batch = 0; batch < batchCount && !stopped; batch++) {
          const results = await runDueSourceSync(client, options);
          if (!results.length) break;
          for (const result of results) {
            if (result.status === 'rejected') {
              report.error(JSON.stringify({event:'career_source_sync_failed', message:result.reason.message}));
            }
          }
          await options.onTick?.(results);
          if (batch === batchCount - 1) delay = 1000;
        }
      }
    } catch (error) {
      report.error(JSON.stringify({event:'monitoring_tick_failed', message:error.message}));
    } finally {
      if (!stopped) timer = setTimeout(tick, delay);
    }
  }

  void tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

const entryPath = process.argv[1] && resolve(process.argv[1]);
if (entryPath === fileURLToPath(import.meta.url)) {
  const {supabaseAdmin} = await import('./supabase.js');
  const stop = startMonitorWorker(supabaseAdmin);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
