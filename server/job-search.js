const JOB_TYPES = new Set(['internship','fresher','graduate']);
const EMPLOYMENT_TYPES = new Set(['full_time','part_time']);
const WORK_MODES = new Set(['remote','hybrid','onsite']);
const SORTS = new Set(['relevance','newest','verified']);

function boundedText(value, maxLength) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) || null : null;
}
function boundedInteger(value, fallback, min, max) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

export async function searchVerifiedJobs(client, query) {
  if (!client) {
    const error = new Error('Public Supabase search is not configured on the server.');
    error.status = 503;
    throw error;
  }
  const pageSize = boundedInteger(query.limit, 25, 1, 50);
  const page = boundedInteger(query.page, 1, 1, 1_000_000);
  const experience = boundedText(query.experience, 8);
  const experienceBounds = {
    '0': [0,0],
    '0-1': [0,1],
    '0-2': [0,2]
  }[experience] || [null,null];
  const jobType = boundedText(query.type, 20);
  const employmentType = EMPLOYMENT_TYPES.has(jobType) ? jobType : null;
  const workMode = boundedText(query.work_mode, 20);
  const sort = boundedText(query.sort, 20);

  const {data,error} = await client.rpc('search_verified_jobs', {
    p_query:boundedText(query.q, 120),
    p_country:boundedText(query.country, 80),
    p_city:boundedText(query.city, 80),
    p_job_type:JOB_TYPES.has(jobType) ? jobType : null,
    p_employment_type:employmentType,
    p_work_mode:WORK_MODES.has(workMode) ? workMode : null,
    p_experience_min:experienceBounds[0],
    p_experience_max:experienceBounds[1],
    p_sort:SORTS.has(sort) ? sort : 'relevance',
    p_limit:pageSize,
    p_offset:(page - 1) * pageSize
  });
  if (error) {
    const migrationMissing = error.code === 'PGRST202' || error.code === 'PGRST205';
    const failure = new Error(migrationMissing
      ? 'Verified job search is not initialized. Apply the Supabase jobs migration first.'
      : 'Could not search verified job listings.');
    failure.status = migrationMissing ? 503 : 502;
    failure.code = error.code;
    throw failure;
  }
  return {
    items:Array.isArray(data?.items) ? data.items : [],
    total:Number.isSafeInteger(Number(data?.total)) ? Number(data.total) : 0,
    page,
    pageSize
  };
}
const GLOBAL_TYPES = new Set(['internship','fresher','graduate','full_time','part_time','contract','apprenticeship','unknown']);
const CATEGORIES = new Set(['software_engineering','ai_ml','backend','frontend','full_stack','data_science','devops','cloud','cybersecurity','fde','other']);
const EXPERIENCE_RANGES = new Map([
  ['0',[0,0]], ['0-1',[0,1]], ['0-2',[0,2]], ['1-3',[1,3]], ['3+',[3,null]]
]);
const EXPERIENCE_LEVELS = new Set(['student','fresher','entry','mid','senior']);
const POSTED_WINDOWS = new Set(['24h','7d','30d']);
const INTERNSHIP_TERMS = /\b(?:interns?|internships?)\b/gi;
const FRESHER_TERMS = /\b(?:freshers?|new[- ]grad(?:s|uates?)?|entry[- ]level|graduate[- ](?:programs?|roles?|jobs?))\b/gi;
const COUNTRY_ALIASES = new Map([
  ['us','United States'], ['usa','United States'], ['united states of america','United States'],
  ['uk','United Kingdom'], ['gb','United Kingdom'], ['uae','United Arab Emirates']
]);
const ID = /^(?:[1-9]\d{0,18}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i;

export function isRecordId(value) {
  return typeof value === 'string' && ID.test(value) && (!/^\d+$/.test(value) || BigInt(value) <= 9223372036854775807n);
}

export function parseGlobalJobFilters(query = {}) {
  const type = boundedText(query.type, 30)?.replace('graduate_program','graduate');
  const country = boundedText(query.country, 80);
  const company = typeof query.company_id === 'number' ? String(query.company_id) : query.company_id;
  const categoryChoice = boundedText(query.category, 40);
  const category = categoryChoice === 'sde' ? 'software_engineering' : categoryChoice;
  const workMode = boundedText(query.work_mode, 20);
  const experience = boundedText(query.experience, 15);
  const posted = boundedText(query.posted, 8);
  const year = Number(query.graduation_year);
  const [experienceMin, experienceMax] = EXPERIENCE_RANGES.get(experience) || [null,null];
  const jobType = GLOBAL_TYPES.has(type) && !EMPLOYMENT_TYPES.has(type) && type !== 'contract' ? type : null;
  const employmentType = type === 'contract' || EMPLOYMENT_TYPES.has(type) ? type : null;
  return {
    p_query:boundedText(query.q, 160),
    p_country:COUNTRY_ALIASES.get(country?.toLowerCase()) || country,
    p_city:boundedText(query.city, 80),
    p_company_id:isRecordId(company) ? company : null,
    p_job_type:jobType,
    p_employment_type:employmentType,
    p_category:CATEGORIES.has(category) ? category : null,
    p_work_mode:WORK_MODES.has(workMode) ? workMode : null,
    p_experience_level:EXPERIENCE_LEVELS.has(experience) ? experience : null,
    p_experience_min:experienceMin,
    p_experience_max:experienceMax,
    p_posted:POSTED_WINDOWS.has(posted) ? posted : null,
    p_graduation_year:Number.isInteger(year) && year >= 2020 && year <= 2100 ? year : null
  };
}

export async function searchGlobalJobs(client, query = {}) {
  if (!client) throw Object.assign(new Error('Supabase job search is not configured.'), {status:503});
  const pageSize = boundedInteger(query.limit, 25, 1, 50);
  const page = boundedInteger(query.page, 1, 1, 10_000);
  const filters = parseGlobalJobFilters(query);
  if (query.company_id && !filters.p_company_id) {
    throw Object.assign(new Error('Enter a valid company ID.'), {status:400});
  }
  if (query.scope === 'early-career') {
    const original = filters.p_query || '';
    const withoutInternship = original.replace(INTERNSHIP_TERMS, ' ');
    const withoutRoleTypes = withoutInternship.replace(FRESHER_TERMS, ' ');
    const internships = original !== withoutInternship;
    const freshers = withoutInternship !== withoutRoleTypes;
    filters.p_query = withoutRoleTypes.replace(/\s+/g, ' ').trim() || null;
    filters.p_job_type = internships === freshers ? 'early_career'
      : internships ? 'early_career_internship' : 'early_career_fresher';
  }
  const {data,error} = await client.rpc('search_global_jobs', {
    ...filters,
    p_sort:SORTS.has(query.sort) ? query.sort : 'relevance',
    p_limit:pageSize,
    p_offset:(page - 1) * pageSize
  });
  if (error) {
    const missing = ['PGRST202','PGRST205','42P01'].includes(error.code);
    throw Object.assign(new Error(missing
      ? 'Global job search is unavailable until the Supabase migrations are applied.'
      : 'Could not search verified jobs.'), {status:missing ? 503 : 502, code:error.code});
  }
  return {items:Array.isArray(data?.items) ? data.items : [],total:Number(data?.total) || 0,page,pageSize};
}
