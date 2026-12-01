import {supabaseAdmin} from './supabase.js';
import {startMonitorWorker} from './monitor-worker.js';
import {runCompanyDiscovery} from './company-discovery.js';
import {runNotificationCycle} from './notifications.js';

function startPeriodicTask(name, operation, delay) {
  let running;
  let lastErrorAt = 0;
  const tick = () => {
    if (running) return;
    running = Promise.resolve().then(operation).catch((error) => {
      if (Date.now() - lastErrorAt < 60_000) return;
      lastErrorAt = Date.now();
      console.error(JSON.stringify({level:'error',event:name,message:error.message,code:error.code || null}));
    }).finally(() => {running = null;});
  };
  tick();
  const timer = setInterval(tick,delay);
  return async () => {clearInterval(timer); await running;};
}

if (!supabaseAdmin) {
  console.warn(JSON.stringify({level:'warn',event:'worker_disabled',message:'Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to run the background worker.'}));
  if (process.env.NODE_ENV === 'production') process.exitCode = 1;
} else {
  const stopMonitor = startMonitorWorker(supabaseAdmin,{
    async beforeTick() {
      const {data,error} = await supabaseAdmin.from('global_monitor_settings').select('enabled').eq('id',true).single();
      if (error) throw Object.assign(new Error('Could not read global monitoring settings.'),{code:error.code});
      return data.enabled;
    }
  });
  const stopDiscovery = startPeriodicTask('company_discovery',async () => {
    const {error} = await supabaseAdmin.rpc('requeue_watchlist_checks');
    if (error) throw error;
    return runCompanyDiscovery(supabaseAdmin, {bulkLimit:4});
  },15_000);
  const stopAlerts = startPeriodicTask('job_alerts',() => runNotificationCycle(supabaseAdmin),30_000);
  console.info(JSON.stringify({level:'info',event:'background_worker_started'}));
  const stop = () => Promise.all([stopMonitor(),stopDiscovery(),stopAlerts()]);
  process.once('SIGTERM',stop);
  process.once('SIGINT',stop);
}
