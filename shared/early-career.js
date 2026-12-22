const EXCLUDED_ROLE_TITLE = /\b(?:senior|sr\.?|staff|principal|lead|mgr|director|head(?:\s+of)?|vp|vice\s+president|chief|architect|fellow|distinguished|partner|president|evp|svp|avp|team\s+lead|tech\s+lead|engineering\s+manager|account\s+executive|recruiter|recruiting|talent\s+acquisition\s+(?:lead|manager|specialist|partner))\b/i;
const EXCLUDED_PROGRAM_STAFF = /\b(?:internship|intern|co[- ]op|campus|university|early[- ]?career)\s+(?:program\s+)?(?:manager|coordinator|recruiter|specialist|lead|partner)\b/i;
const EXCLUDED_MANAGER = /\bmanager\b/i;
const EXCLUDED_SENIOR_ROMAN = /\b(?:engineer|developer|sde|swe|analyst|scientist|designer)\s*(?:ii|iii|iv|v|2|3|4|5|-2|-3|-4|-5)\b/i;
const INTERN_TITLE = /\b(?:intern|interns|internship|internships|co-op|coop|summer\s+analyst|winter\s+intern|spring\s+intern|fall\s+intern|industrial\s+trainee|student\s+trainee)\b/i;
const FRESHER_TITLE = /\b(?:fresher|freshers|new\s*grad(?:uate)?s?|university\s+grad(?:uate)?s?|campus\s+(?:hire|graduate|hiring)|college\s+grad(?:uate)?s?|graduate\s+(?:engineer|trainee|analyst|developer|software|program|scheme|associate|technician)|early[- ]?career|entry[- ]?level|junior|jr\.?|trainee|apprentice(?:ship)?|(?:software|backend|frontend|full[- ]?stack|data|ml|ai|cloud|devops|qa|test|support|security|systems|network|platform)?\s*(?:engineer|developer|analyst|sde|swe)\s*(?:i|1|-i|-1)\b)\b/i;
const EXPLICIT_HIGH_EXPERIENCE = /\b(?:minimum(?:\s+of)?|at\s+least|requires?|\+)?\s*(?:[2-9]|1\d)\s*\+\s*(?:years?|yrs?)\s*(?:of\s+)?(?:[\w]+\s+){0,3}experience\b|\b(?:minimum(?:\s+of)?|at\s+least|requires?)\s*(?:[3-9]|1\d)\s*(?:years?|yrs?)\s*(?:of\s+)?(?:[\w]+\s+){0,3}experience\b/i;
const RANGE_HIGH_EXPERIENCE = /\b(?:[2-9]|1\d)\s*(?:-|–|—|to)\s*\d+\s*(?:years?|yrs?)\s*(?:of\s+)?(?:[\w]+\s+){0,3}experience\b/i;
const ENTRY_EVIDENCE = /\b(?:0\s*(?:-|–|—|to)\s*[12]\s*(?:years?|yrs?)|entry[- ]?level|new\s*grad(?:uate)?|fresher|freshers|no\s+prior\s+experience|recent\s+grad(?:uate)?)\b/i;
const NEGATED_EARLY_CAREER = /\bnot\s+(?:intended\s+for|designed\s+for|meant\s+for|for|suitable\s+for|open\s+to|an?)\s+(?:[^.\n]{0,60}\b)?(?:intern(?:ship)?s?|new\s*grad(?:uate)?s?|entry[- ]?level|freshers?)\b/i;

/**
 * Classify a normalized job record strictly into 'internship', 'fresher', or null.
 * Non-early-career, senior, leadership, and 2+/3+ year experienced roles return null.
 */
export function classifyEarlyCareerRole(record = {}) {
  const title = String(record.title || '').trim();
  const description = String(record.description || '');
  if (!title) return null;

  const isInternTitle = INTERN_TITLE.test(title);
  const isInternType = record.job_type === 'internship' || record.employment_type === 'internship';

  if (EXCLUDED_PROGRAM_STAFF.test(title)) return null;
  if (EXCLUDED_ROLE_TITLE.test(title)) return null;
  if (EXCLUDED_MANAGER.test(title) && !isInternTitle) return null;
  if (EXCLUDED_SENIOR_ROMAN.test(title) && !isInternTitle) return null;

  const minYears = record.experience_min_years;
  const maxYears = record.experience_max_years;
  if (Number.isFinite(minYears) && minYears >= 2) return null;
  if (NEGATED_EARLY_CAREER.test(description) || EXPLICIT_HIGH_EXPERIENCE.test(description) ||
      RANGE_HIGH_EXPERIENCE.test(description) ||
      /\b(?:minimum(?: of)?|at least|requires?)\s+2\s+(?:years?|yrs?)\s+(?:of\s+)?(?:\w+\s+){0,3}experience\b/i.test(description)) return null;

  if (isInternTitle || isInternType) return 'internship';

  // Some careers pages put the required experience directly in the title.
  // A junior role with a positive lower bound is not entry-level for a fresher.
  if (/\b[1-9]\d*\s*(?:\+|[-–—]\s*\d+|to\s+\d+)?\s*(?:years?|yrs?)\b/i.test(
    title.replace(/\b0\s*(?:[-–—]|to)\s*\d+\s*(?:years?|yrs?)\b/gi, ''))) return null;
  if (/\b[1-9]\d*\s*(?:[-–—]|to)\s*\d+\s*(?:years?|yrs?)\b[^.\n]{0,60}\bexperience\b/i.test(description)) return null;

  const hasExplicitFresherTitle = FRESHER_TITLE.test(title);
  const isGraduateOrFresherType = record.job_type === 'fresher' || record.job_type === 'graduate' || record.experience_level === 'fresher';

  // A minimum of one year excludes most graduates unless explicitly welcomed.
  if ((minYears >= 1 || (minYears == null && /\b(?<![0-9–—-])(?:at least |minimum (?:of )?)?1\+?\s*(?:-|–|—|to)?\s*\d?\s*(?:years?|yrs?)['’]?\s+(?:of )?(?:\w+ ){0,3}experience\b/i.test(description))) &&
      !/\b(?:freshers?|new graduates?|recent graduates?) (?:are )?(?:also )?(?:welcome|eligible|encouraged|can apply)\b/i.test(description)) return null;
  if (hasExplicitFresherTitle || isGraduateOrFresherType) return 'fresher';
  if (Number.isFinite(maxYears) && maxYears > 2) {
    return null;
  }

  if ((minYears === 0 && (maxYears == null || maxYears <= 2)) || ENTRY_EVIDENCE.test(description)) {
    return 'fresher';
  }

  return null;
}

const QUERY_SYNONYMS = [
  [/\bsde\b/g, 'software engineer'],
  [/\bswe\b/g, 'software engineer'],
  [/\bml\b/g, 'machine learning'],
  [/\bai\b/g, 'artificial intelligence ai'],
  [/\bfde\b/g, 'forward deployed engineer'],
  [/\bfrontend\b/g, 'front end frontend'],
  [/\bbackend\b/g, 'back end backend'],
  [/\bfullstack\b/g, 'full stack fullstack'],
];

const CITY_NAMES = [
  ['bengaluru', 'bangalore'], ['gurugram', 'gurgaon'], ['mumbai', 'bombay'],
  ['kolkata', 'calcutta'], ['chennai', 'madras'], ['puducherry', 'pondicherry'],
  ['mysuru', 'mysore'], ['kochi', 'cochin'], ['thiruvananthapuram', 'trivandrum'],
  ['mangaluru', 'mangalore'], ['visakhapatnam', 'vizag'], ['panaji', 'panjim'],
  ['tiruchirappalli', 'trichy'], ['bhubaneswar', 'bhubaneshwar'],
].map(names => [new RegExp('\\b(?:' + names.join('|') + ')\\b', 'i'), names.join(' ')]);

export function normalizeSearchTerms(raw = '') {
  let text = String(raw || '').toLowerCase().replace(/[^\p{L}\p{N}\s.+#-]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return [];
  for (const [pattern, replacement] of QUERY_SYNONYMS) {
    text = text.replace(pattern, replacement);
  }
  return [...new Set(text.split(/\s+/).filter(Boolean))].slice(0, 12);
}

/**
 * Score how well an early-career role matches a search query (0 = no match).
 */
export function scoreRoleMatch(role, rawQuery = '') {
  const query = String(rawQuery || '').trim().toLowerCase();
  if (!query) return 1;
  const terms = normalizeSearchTerms(query);
  if (!terms.length) return 1;

  const title = `${role.title || ''} ${role.normalizedTitle || ''}`.toLowerCase();
  const company = (role.companyName || '').toLowerCase();
  let location = `${role.location || ''} ${role.country || ''} ${role.workMode || ''}`.toLowerCase();
  for (const [pattern, names] of CITY_NAMES) {
    if (pattern.test(location)) location += ' ' + names;
  }
  const meta = `${role.roleType || ''} ${role.category || ''} ${role.description || ''}`.toLowerCase();
  const full = `${title} ${company} ${location} ${meta}`;

  if (title.includes(query)) return 100;
  if (company.includes(query)) return 85;

  let score = 0;
  for (const term of terms) {
    if (!full.includes(term)) {
      if (term === 'ai' && /\bai\b/i.test(full)) {
        score += 10;
        continue;
      }
      return 0;
    }
    if (title.includes(term)) score += 25;
    else if (company.includes(term)) score += 20;
    else if (location.includes(term)) score += 12;
    else score += 5;
  }
  return score;
}
