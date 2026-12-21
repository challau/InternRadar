import 'dotenv/config';

const base = 'http://127.0.0.1:' + (Number(process.env.PORT) || 4317) + '/api/';
async function read(path) {
  const response = await fetch(base + path, { signal: AbortSignal.timeout(6000) });
  if (!response.ok) throw new Error('Local server returned ' + response.status);
  return response.json();
}

try {
  const { coverage, totalCompanies, monitoringEnabled, worker } = await read('status');
  const running = monitoringEnabled && Date.now() - Date.parse(worker?.lastTickAt) < 30000;
  console.log(new Date().toLocaleString(), running ? 'Monitor running' : 'Monitor paused or unresponsive');
  console.log(coverage.scheduled, 'of', totalCompanies, 'companies scheduled');
  console.log(coverage.current, 'current job sources,', coverage.pageOnly, 'page changes only,', coverage.overdue, 'overdue');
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
