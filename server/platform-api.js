import {Router} from 'express';
import {isRecordId, searchGlobalJobs} from './job-search.js';
import {databaseError, httpError, requireDatabase} from './http.js';

export const JOB_COLUMNS = [
  'id','source_id','source_platform','company_id','external_job_id','company_name','company_website','title',
  'original_title','normalized_title','description','location_text','city','state','country','countries','job_type',
  'employment_type','job_category','work_mode','experience_level','experience_min_years','experience_max_years',
  'experience_text','salary_text','eligibility_text','graduation_year','internship_duration','posted_at',
  'application_deadline','last_verified_at','application_url','status','change_status','created_at','updated_at'
].join(',');

export function createPlatformRouter({publicClient, adminClient, adminOnly}) {
  const router = Router();
  const findJobs = async (req,res) => {
    const results = await searchGlobalJobs(publicClient, req.query);
    res.set('Cache-Control','private, max-age=15').json(results);
  };
  router.get(['/jobs','/jobs/search'],findJobs);
  router.get('/jobs/trending',async (req,res) => {
    res.json(await searchGlobalJobs(publicClient,{sort:'newest',posted:'7d',limit:req.query.limit || 10}));
  });
  router.get('/jobs/:id',async (req,res) => {
    if (!/^\d+$/.test(req.params.id) || !isRecordId(req.params.id)) throw httpError(400,'Enter a valid job ID.');
    const {data,error} = await requireDatabase(publicClient).from('jobs').select(JOB_COLUMNS).eq('id',req.params.id).maybeSingle();
    if (error) throw databaseError(error,'Could not load the job.');
    if (!data) throw httpError(404,'This job is no longer available in public search.');
    res.json(data);
  });

  const dashboard = async (req,res) => {
    const {data,error} = await requireDatabase(adminClient).rpc('global_dashboard_stats');
    if (error) throw databaseError(error,'Could not load dashboard statistics.');
    res.set('Cache-Control','private, max-age=15').json(data);
  };
  router.get(['/dashboard','/dashboard/stats'],dashboard);
  router.get('/dashboard/recent-jobs',async (req,res) => {
    const {data,error} = await requireDatabase(adminClient).rpc('global_dashboard_stats');
    if (error) throw databaseError(error,'Could not load recent jobs.');
    res.json(data.recent_jobs);
  });
  router.get('/dashboard/company-stats',async (req,res) => {
    const {data,error} = await requireDatabase(adminClient).rpc('global_dashboard_stats');
    if (error) throw databaseError(error,'Could not load company statistics.');
    res.json(data.recent_companies);
  });

  const loadMonitoring = async (req,res) => {
    const client = requireDatabase(adminClient);
    const [settings,sources,logs] = await Promise.all([
      client.from('global_monitor_settings').select('enabled,updated_at').eq('id',true).single(),
      client.from('company_sources').select('id,company_id,provider,career_url,is_verified,connection_status,monitoring_enabled,poll_interval_minutes,last_checked_at,last_successful_at,next_sync_at,failure_count,companies(name)')
        .order('updated_at',{ascending:false}).limit(100),
      client.from('monitoring_logs').select('id,source_id,event_type,message,created_at')
        .order('created_at',{ascending:false}).limit(50)
    ]);
    const error = settings.error || sources.error || logs.error;
    if (error) throw databaseError(error,'Could not load monitoring activity.');
    const publicLogs = (logs.data || []).map((item) => item.event_type === 'failure'
      ? {...item,message:'A career source could not be synchronized.'} : item);
    res.set('Cache-Control','private, max-age=15').json({
      enabled:settings.data.enabled,
      sources:(sources.data || []).map(({companies,...source}) => ({...source,company_name:companies?.name})),
      logs:publicLogs
    });
  };
  router.get(['/monitoring','/monitoring/status'],loadMonitoring);
  router.get('/monitoring/logs',adminOnly,async (req,res) => {
    const {data,error} = await requireDatabase(adminClient).from('monitoring_logs')
      .select('id,source_id,event_type,message,created_at').order('created_at',{ascending:false}).limit(100);
    if (error) throw databaseError(error,'Could not load monitoring logs.');
    res.set('Cache-Control','no-store').json(data);
  });
  router.post(['/monitoring/start','/monitoring/stop'],adminOnly,async (req,res) => {
    const {data,error} = await requireDatabase(adminClient).from('global_monitor_settings')
      .update({enabled:req.path === '/monitoring/start',updated_at:new Date().toISOString()})
      .eq('id',true).select('enabled,updated_at').single();
    if (error) throw databaseError(error,'Could not update monitoring settings.');
    res.json(data);
  });
  return router;
}
