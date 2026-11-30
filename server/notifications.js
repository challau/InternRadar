import process from 'node:process';

const MAX_ATTEMPTS = 5;

export function emailAlertsConfigured(env = process.env) {
  if (!env.RESEND_API_KEY || !env.ALERT_FROM_EMAIL || !env.INTERNRADAR_PUBLIC_URL) return false;
  try {
    const url = new URL(env.INTERNRADAR_PUBLIC_URL);
    return !url.username && !url.password && (url.protocol === 'https:' || (
      env.NODE_ENV !== 'production' && url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname)
    ));
  } catch {
    return false;
  }
}

async function sendEmail(item, env, fetcher) {
  const url = new URL(`/jobs/${item.job_id}`, env.INTERNRADAR_PUBLIC_URL);
  const subject = `${item.title} at ${item.company}`.replace(/[\r\n]+/g,' ').slice(0,160);
  try {
    const response = await fetcher('https://api.resend.com/emails',{
      method:'POST', redirect:'error', signal:AbortSignal.timeout(10_000),
      headers:{
        Authorization:`Bearer ${env.RESEND_API_KEY}`,
        'Content-Type':'application/json',
        'Idempotency-Key':`internradar-job-alert/${item.id}`
      },
      body:JSON.stringify({from:env.ALERT_FROM_EMAIL,to:[item.email],subject:`InternRadar · ${subject}`,
        text:`A new verified listing matched your InternRadar alert.\n\n${subject}\n${url.href}\n\nManage alerts in your InternRadar account settings.`})
    });
    await response.body?.cancel();
    if (response.ok) return {state:'sent'};
    if (response.status === 409 || response.status === 429 || response.status >= 500) {
      return {state:'pending',delay:Number(response.headers.get('Retry-After')) || 0};
    }
    return {state:'failed'};
  } catch {
    return {state:'pending'};
  }
}

export async function runNotificationCycle(client, {env = process.env, fetcher = fetch} = {}) {
  const queued = await client.rpc('enqueue_job_alerts');
  if (queued.error) throw Object.assign(new Error('Could not queue matching job alerts.'),{code:queued.error.code});
  if (!emailAlertsConfigured(env)) return {queued:Number(queued.data) || 0,sent:0};
  const claimed = await client.rpc('claim_job_alert_emails',{p_limit:12});
  if (claimed.error) throw Object.assign(new Error('Could not claim queued email alerts.'),{code:claimed.error.code});
  let sent = 0;
  for (const item of claimed.data || []) {
    const result = item.email ? await sendEmail(item,env,fetcher) : {state:'failed'};
    const state = result.state === 'pending' && item.attempts >= MAX_ATTEMPTS ? 'failed' : result.state;
    const patch = {delivery_state:state,lease_token:null};
    if (state === 'pending') {
      const delay = Math.min(3600, Math.max(result.delay || 0, 60 * 2 ** Math.min(item.attempts - 1, 5)));
      patch.next_attempt_at = new Date(Date.now() + delay * 1000).toISOString();
    }
    const {error} = await client.from('notifications').update(patch).eq('id',item.id).eq('lease_token',item.lease_token);
    if (error) {
      console.error(JSON.stringify({level:'error',event:'alert_delivery_state',code:error.code}));
      continue;
    }
    if (state === 'sent') sent++;
  }
  return {queued:Number(queued.data) || 0,sent};
}
