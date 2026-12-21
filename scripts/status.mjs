import 'dotenv/config';

const base = 'http://127.0.0.1:' + (Number(process.env.PORT) || 4317) + '/api/';
async function read(path) {
  const response = await fetch(base + path, { signal: AbortSignal.timeout(6000) });
  if (!response.ok) throw new Error('Local server returned ' + response.status);
  return response.json();
}

try {
  const { coverage, checks, totalCompanies, monitoringEnabled, worker } = await read('status');
  const running = monitoringEnabled && Date.now() - Date.parse(worker?.lastTickAt) < 30000;
  console.log(new Date().toLocaleString(), running ? 'Monitor running' : 'Monitor paused or unresponsive');
  console.log(coverage.scheduled, 'of', totalCompanies, 'companies scheduled');
  console.log(checks.successfulLastMinute, 'successful job checks in the last 60 seconds, including', checks.partialLastMinute, 'partial checks');
  console.log(checks.attemptedLastMinute, 'companies attempted in 60 seconds including discovery and failures');
  for (const minute of checks.minutes) {
    console.log('Minute ending', new Date(minute.end).toLocaleTimeString(), '·', minute.successful, 'successful of', minute.attempted, 'attempted');
  }
  if (checks.everyMinute == null) console.log('Measuring repeat coverage over three full minutes.');
  else console.log(checks.everyMinute, 'companies succeeded in all three minutes,', checks.distinct, 'in at least one');
  console.log(checks.successfulLastHour, 'successful in the last hour,', coverage.pageOnly, 'page changes only,', coverage.overdue, 'overdue');
  console.log(coverage.pending, 'queued,', coverage.failed, 'retrying,', coverage.unresolved, 'unresolved');
  for (const region of ['India', 'Global']) {
    for (const type of ['internship', 'fresher']) {
      const params = new URLSearchParams({ group: 'company', roleType: type, limit: '1' });
      if (region === 'India') params.set('country', 'India');
      const { total, roleTotal } = await read('roles?' + params);
      console.log(region, type, '·', total, 'companies ·', roleTotal, 'listings');
    }
  }
  console.log('Global includes India. One company may offer both role types.');
  if (!running) process.exitCode = 1;
} catch (error) {
  console.error('Cannot read the local monitor.', error.message);
  process.exitCode = 1;
}
