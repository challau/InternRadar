import {createClient} from '@supabase/supabase-js';
import {runHostedMonitorCycle} from '../../../server/monitor-cycle.js';

import {fetchRobotsAllowed} from '../../../server/company-network.js';
import {pinnedHttps} from './pinned-https.js';

const fetchPage = (url, options) => fetchRobotsAllowed(url, {...options, transport:pinnedHttps});
const url = Deno.env.get('SUPABASE_URL')!;
const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  || Object.values(JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'))[0];
const client = createClient(url, String(secret), {auth:{persistSession:false,autoRefreshToken:false}});
const headers = {'Cache-Control':'no-store'};

Deno.serve(async (request) => {
  if (request.method !== 'POST') {
    return Response.json({error:'Method not allowed.'}, {status:405,headers:{...headers,Allow:'POST'}});
  }
  const token = /^Bearer ([a-f0-9]{64})$/i.exec(request.headers.get('Authorization') || '')?.[1];
  if (!token) return Response.json({error:'Worker authorization required.'}, {status:401,headers});

  try {
    const {data:authorized,error} = await client.rpc('verify_internradar_worker_token', {p_token:token});
    if (error) throw new Error('Monitoring authorization is temporarily unavailable.');
    if (authorized !== true) {
      return Response.json({error:'Worker authorization required.'}, {status:401,headers});
    }
    const result = await runHostedMonitorCycle(client, {fetchPage});
    return Response.json(result, {headers});
  } catch (error) {
    console.error('InternRadar monitoring:', error instanceof Error ? error.message : 'Worker failed');
    return Response.json({error:'The monitoring cycle failed.'}, {status:503,headers});
  }
});
