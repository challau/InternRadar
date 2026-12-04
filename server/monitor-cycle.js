import {runCompanyDiscovery} from './company-discovery.js';
import {runDueSourceSync} from './verified-monitor.js';

export async function runHostedMonitorCycle(client, {fetchPage} = {}) {
  const currentTime = new Date().toISOString();
  const [settings, deadlines] = await Promise.all([
    client.from('global_monitor_settings').select('enabled').eq('id', true).single(),
    client.rpc('expire_radar_deadlines', {p_now:currentTime})
  ]);
  if (settings.error || !settings.data) throw new Error('Could not load the monitoring setting.');
  if (deadlines.error) throw new Error('Could not update expired job deadlines.');
  if (!settings.data.enabled) return {enabled:false};

  const {error:queueError} = await client.rpc('requeue_watchlist_checks');
  if (queueError) throw new Error('Could not queue watchlist checks.');

  const [sources, discovery] = await Promise.allSettled([
    syncDueSources(client),
    runCompanyDiscovery(client, {fetchPage, bulkLimit:12, signal:AbortSignal.timeout(50_000)})
  ]);
  if (sources.status === 'rejected') throw sources.reason;
  if (discovery.status === 'rejected') throw discovery.reason;

  return {
    enabled:true,
    sources:sources.value,
    discovery:{
      processed:discovery.value.filter((result) => result.status === 'fulfilled' && result.value !== 'already_claimed').length,
      failed:discovery.value.filter((result) => result.status === 'rejected').length
    }
  };
}

async function syncDueSources(client) {
  const started = Date.now();
  const tally = {successful:0, failed:0};
  for (let batch = 0; batch < 3 && Date.now() - started < 35_000; batch++) {
    const results = await runDueSourceSync(client, {concurrency:4, signal:AbortSignal.timeout(45_000)});
    for (const result of results) {
      if (result.status === 'fulfilled') tally.successful++;
      else tally.failed++;
    }
    if (results.length < 4) break;
  }
  return tally;
}
