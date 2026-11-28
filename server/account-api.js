import {Router} from 'express';
import {isRecordId, parseGlobalJobFilters} from './job-search.js';
import {databaseError,httpError,rateLimit,requireDatabase} from './http.js';
import {JOB_COLUMNS} from './platform-api.js';
import {emailAlertsConfigured} from './notifications.js';

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const THEMES = new Set(['system','dark','light']);
const SEARCH_FILTERS = ['type','country','city','company_id','category','work_mode','experience','posted','graduation_year','sort'];
const COLLECTIONS = {
  saved:{relation:'saved_jobs', key:'job_id'},
  applied:{relation:'applied_jobs', key:'job_id'},
  favorites:{relation:'favorite_companies', key:'company_id'}
};
const WEEK = 7 * 86400000;

function safeQuery(value) {
  return typeof value === 'string' ? value.trim().slice(0,160) : '';
}

function safeFilters(filters) {
  return Object.fromEntries(SEARCH_FILTERS.flatMap((name) => {
    const value = filters?.[name];
    if (typeof value === 'string' && value.trim()) return [[name,value.trim().slice(0,80)]];
    if (typeof value === 'number' && Number.isSafeInteger(value)) return [[name,value]];
    return [];
  }));
}

function trackedJob(job) {
  if (!job) return null;
  if (job.status !== 'active' || Date.parse(job.last_verified_at) < Date.now() - WEEK) {
    return {...job, status:job.status === 'active' ? 'unknown' : job.status, application_url:null};
  }
  return job;
}

function readFailure(result, message) {
  if (result.error) throw databaseError(result.error,message);
  return result.data;
}

export function createAccountRouter({publicClient,adminClient}) {
  const router = Router();
  const verifyUser = async (req,res,next) => {
    const token = /^Bearer ([^\s]{1,4096})$/i.exec(req.get('Authorization') || '')?.[1];
    if (!token) throw httpError(401,'Sign in to use your InternRadar account.');
    if (!publicClient) throw httpError(503,'Supabase authentication is unavailable.');
    const {data,error} = await publicClient.auth.getUser(token);
    if (error?.status >= 500 || error?.name === 'AuthRetryableFetchError') {
      throw httpError(503,'Authentication is temporarily unavailable.');
    }
    if (error || !data?.user || data.user.is_anonymous) throw httpError(401,'Your session has expired. Sign in again.');
    req.accountUser = data.user;
    res.set('Cache-Control','no-store');
    next();
  };
  router.use('/account',verifyUser,rateLimit(90,60_000,(req) => req.accountUser.id));
  router.get('/account',async (req,res) => {
    const client = requireDatabase(adminClient);
    const userId = req.accountUser.id;
    const recent = (name,fields,limit) => client.from(name).select(fields).eq('user_id',userId)
      .order('created_at',{ascending:false}).limit(limit);
    const [saved,applied,favorites,history,alerts,notifications,preferences] = await Promise.all([
      recent('saved_jobs',`created_at,jobs(${JOB_COLUMNS})`,100),
      recent('applied_jobs',`created_at,jobs(${JOB_COLUMNS})`,100),
      recent('favorite_companies','created_at,companies(id,name,website,country,careers_url)',100),
      recent('search_history','id,query,filters,created_at',50),
      recent('job_alerts','id,query,filters,channel,enabled,created_at',25),
      recent('notifications','id,job_id,channel,delivery_state,read_at,created_at,jobs(id,title,company_name,status)',50),
      client.from('user_preferences').select('theme,graduation_year').eq('user_id',userId).maybeSingle()
    ]);
    const failure = [saved,applied,favorites,history,alerts,notifications,preferences].find((result) => result.error);
    if (failure) throw databaseError(failure.error,'Could not load your account.');
    const jobs = (result) => (result.data || []).map((row) => {
      const job = trackedJob(row.jobs);
      return job && {...job,tracked_at:row.created_at};
    }).filter(Boolean);
    res.json({
      saved:jobs(saved), applied:jobs(applied),
      favorites:(favorites.data || []).map(({companies}) => companies).filter(Boolean),
      history:history.data || [], alerts:alerts.data || [],
      notifications:(notifications.data || []).map(({jobs:job,...notification}) => ({...notification,job})),
      preferences:preferences.data,
      email_alerts_available:emailAlertsConfigured() && Boolean(req.accountUser.email_confirmed_at)
    });
  });

  async function changeCollection(req,res,collection,recordId,remove) {
    const client = requireDatabase(adminClient);
    const {relation,key} = collection;
    if (!isRecordId(recordId) || (key === 'job_id' && !/^\d+$/.test(recordId))) throw httpError(400,'Enter a valid record ID.');
    const userId = req.accountUser.id;
    const action = remove
      ? client.from(relation).delete().eq('user_id',userId).eq(key,recordId)
      : client.from(relation).upsert({user_id:userId,[key]:recordId},{onConflict:`user_id,${key}`,ignoreDuplicates:true});
    const {error} = await action;
    if (error?.code === '23503') throw httpError(404,'This listing or company is no longer available.');
    if (error) throw databaseError(error,'Could not update your account.');
    res.status(204).end();
  }

  for (const [name,collection] of Object.entries(COLLECTIONS)) {
    router.put(`/account/${name}/:id`,(req,res) => changeCollection(req,res,collection,req.params.id,false));
    router.delete(`/account/${name}/:id`,(req,res) => changeCollection(req,res,collection,req.params.id,true));
  }
  for (const [action,name] of [['save','saved'],['apply','applied']]) {
    router.post(`/jobs/:id/${action}`,verifyUser,rateLimit(60,60_000,(req) => req.accountUser.id),
      (req,res) => changeCollection(req,res,COLLECTIONS[name],req.params.id,false));
  }

  router.post('/jobs/:id/report',verifyUser,rateLimit(12,60_000,(req) => req.accountUser.id),async (req,res) => {
    if (!/^\d+$/.test(req.params.id) || !isRecordId(req.params.id)) throw httpError(400,'Enter a valid job ID.');
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!reason || reason.length > 500) throw httpError(400,'Enter a reason of 1 to 500 characters.');
    const {error} = await requireDatabase(adminClient).from('job_reports')
      .upsert({user_id:req.accountUser.id,job_id:req.params.id,reason},{onConflict:'user_id,job_id'});
    if (error?.code === '23503') throw httpError(404,'This job is no longer available.');
    if (error) throw databaseError(error,'Could not submit your report.');
    res.status(204).end();
  });

  router.post('/account/history',async (req,res) => {
    const query = safeQuery(req.body?.query);
    const filters = safeFilters(req.body?.filters);
    if (!query && !Object.keys(filters).length) return res.status(204).end();
    const result = await requireDatabase(adminClient).rpc('record_job_search',{
      p_user_id:req.accountUser.id,p_query:query,p_filters:filters
    });
    readFailure(result,'Could not record your search.');
    res.status(204).end();
  });
  router.delete('/account/history',async (req,res) => {
    const result = await requireDatabase(adminClient).from('search_history').delete().eq('user_id',req.accountUser.id);
    readFailure(result,'Could not clear your search history.');
    res.status(204).end();
  });

  router.post('/account/alerts',async (req,res) => {
    const query = safeQuery(req.body?.query);
    const filters = parseGlobalJobFilters(safeFilters(req.body?.filters));
    delete filters.p_query;
    const activeFilters = Object.fromEntries(Object.entries(filters).filter(([,value]) => value !== null));
    const channel = req.body?.channel || 'in_app';
    if (!query && !Object.keys(activeFilters).length) throw httpError(400,'Add a search term or filter for this alert.');
    if (channel !== 'in_app' && channel !== 'email') throw httpError(400,'Choose in-app or email alerts.');
    if (channel === 'email' && !emailAlertsConfigured()) throw httpError(503,'Email alerts have not been configured.');
    if (channel === 'email' && !req.accountUser.email_confirmed_at) throw httpError(409,'Verify your email address first.');
    if (req.body?.enabled !== undefined && typeof req.body.enabled !== 'boolean') throw httpError(400,'Invalid alert state.');
    const result = await requireDatabase(adminClient).rpc('create_job_alert',{
      p_user_id:req.accountUser.id,p_query:query,p_filters:activeFilters,p_channel:channel,p_enabled:req.body?.enabled ?? true
    });
    if (result.error?.code === 'P0001') throw httpError(409,'You can have up to 25 alerts.');
    const alert = readFailure(result,'Could not create your alert.');
    res.status(201).json(Array.isArray(alert) ? alert[0] : alert);
  });
  router.patch('/account/alerts/:id',async (req,res) => {
    if (!UUID.test(req.params.id) || typeof req.body?.enabled !== 'boolean') throw httpError(400,'Invalid alert update.');
    const result = await requireDatabase(adminClient).from('job_alerts').update({enabled:req.body.enabled})
      .eq('user_id',req.accountUser.id).eq('id',req.params.id).select('id,enabled').maybeSingle();
    const alert = readFailure(result,'Could not update your alert.');
    if (!alert) throw httpError(404,'Alert not found.');
    res.json(alert);
  });
  router.delete('/account/alerts/:id',async (req,res) => {
    if (!UUID.test(req.params.id)) throw httpError(400,'Invalid alert ID.');
    const result = await requireDatabase(adminClient).from('job_alerts').delete().eq('user_id',req.accountUser.id).eq('id',req.params.id);
    readFailure(result,'Could not remove your alert.');
    res.status(204).end();
  });

  router.patch('/account/preferences',async (req,res) => {
    const {theme,graduation_year:year} = req.body || {};
    if (theme !== undefined && !THEMES.has(theme)) throw httpError(400,'Choose a valid theme.');
    if (year != null && (!Number.isInteger(year) || year < 2020 || year > 2100)) throw httpError(400,'Enter a valid graduation year.');
    if (theme === undefined && year === undefined) throw httpError(400,'Add a preference to update.');
    const result = await requireDatabase(adminClient).from('user_preferences').upsert({
      user_id:req.accountUser.id,updated_at:new Date().toISOString(),
      ...(theme !== undefined ? {theme} : {}), ...(year !== undefined ? {graduation_year:year} : {})
    },{onConflict:'user_id',defaultToNull:false}).select('theme,graduation_year').single();
    res.json(readFailure(result,'Could not update your preferences.'));
  });
  router.post('/account/notifications/:id/read',async (req,res) => {
    if (!UUID.test(req.params.id)) throw httpError(400,'Invalid notification ID.');
    const result = await requireDatabase(adminClient).from('notifications').update({read_at:new Date().toISOString()})
      .eq('user_id',req.accountUser.id).eq('id',req.params.id).is('read_at',null);
    readFailure(result,'Could not update your notification.');
    res.status(204).end();
  });
  return router;
}
