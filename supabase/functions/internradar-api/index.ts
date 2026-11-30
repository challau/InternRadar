import express from 'express';
import {createHash, timingSafeEqual} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {createClient} from '@supabase/supabase-js';
import {createCompanyRouter} from '../../../server/company-api.js';
import {createPlatformRouter} from '../../../server/platform-api.js';
import {createAccountRouter} from '../../../server/account-api.js';
import {searchGlobalJobs} from '../../../server/job-search.js';
import {apiErrorHandler, httpError, rateLimit} from '../../../server/http.js';

const url = Deno.env.get('SUPABASE_URL')!;
const publishable = Deno.env.get('SUPABASE_ANON_KEY') || Object.values(JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') || '{}'))[0];
const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Object.values(JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'))[0];
const options = {auth:{persistSession:false,autoRefreshToken:false}};
const publicClient = createClient(url, String(publishable), options);
const adminClient = createClient(url, String(secret), options);
const app = express();
app.disable('x-powered-by');
app.use(express.json({limit:'256kb'}));
app.use((req,res,next) => {
  res.set('X-Content-Type-Options','nosniff');
  res.set('Referrer-Policy','strict-origin-when-cross-origin');
  next();
});
app.use(rateLimit(360,60_000));

const adminOnly = async (req,res,next) => {
  const token = /^Bearer ([^\s]{1,4096})$/i.exec(req.get('Authorization') || '')?.[1];
  if (!token) throw httpError(401,'Admin authorization required.');
  const configured = Deno.env.get('ADMIN_TOKEN');
  if (configured && configured.length === token.length && timingSafeEqual(Buffer.from(configured),Buffer.from(token))) return next();
  if (/^[0-9a-f]{64}$/.test(token)) {
    const hash = createHash('sha256').update(token).digest('hex');
    const {data,error} = await adminClient.from('internradar_runtime_tokens').select('purpose').eq('purpose','admin').eq('token_hash',hash).maybeSingle();
    if (error) throw httpError(503,'Admin authorization is temporarily unavailable.');
    if (data) return next();
  }
  if (token.split('.').length === 3) {
    const {data} = await publicClient.auth.getUser(token);
    if (data?.user?.app_metadata?.internradar_admin === true && !data.user.is_anonymous) return next();
  }
  throw httpError(401,'Admin authorization required.');
};

const api = express.Router();
const dependencies = {adminClient,publicClient,adminOnly};
api.get('/health', (req,res) => res.json({ok:true,storage:'supabase'}));
api.get('/ready', async (req,res) => {
  const {error} = await adminClient.from('global_monitor_settings').select('id').eq('id',true).single();
  if (error) throw httpError(503,'The global database is not ready.');
  res.json({ok:true});
});
api.get('/search/jobs', async (req,res) => res.json(await searchGlobalJobs(publicClient,req.query)));
api.use('/global/companies',createCompanyRouter({...dependencies,searchJobs:searchGlobalJobs}));
api.use('/global',createPlatformRouter(dependencies),createAccountRouter(dependencies));
api.use(createPlatformRouter(dependencies),createAccountRouter(dependencies));
app.use(['/internradar-api/api','/api'],api);
app.use((req,res) => res.status(404).json({error:'API route not found.'}));
app.use(apiErrorHandler);
app.listen(8000);
