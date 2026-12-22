const EXCLUDED_ROLE_TITLE = /\b(?:senior|sr\.?|staff|principal|lead|mgr|director|head(?:\s+of)?|vp|vice\s+president|chief|architect|fellow|distinguished|partner|president|evp|svp|avp|team\s+lead|tech\s+lead|engineering\s+manager|account\s+executive|recruiter|recruiting|talent\s+acquisition\s+(?:lead|manager|specialist|partner))\b/i;
const EXCLUDED_PROGRAM_STAFF = /\b(?:internship|intern|co[- ]op|campus|university|early[- ]?career)\s+(?:program\s+)?(?:manager|coordinator|recruiter|specialist|lead|partner)\b/i;
const EXCLUDED_MANAGER = /\bmanager\b/i;
const EXCLUDED_SENIOR_ROMAN = /\b(?:engineer|developer|sde|swe|analyst|scientist|designer)\s*(?:ii|iii|iv|v|2|3|4|5|-2|-3|-4|-5)\b/i;
const INTERN_TITLE = /\b(?:intern|interns|internship|internships|co-op|coop|summer\s+analyst|winter\s+intern|spring\s+intern|fall\s+intern|industrial\s+trainee|student\s+trainee)\b/i;
const FRESHER_TITLE = /\b(?:fresher|freshers|new\s*grad(?:uate)?s?|university\s+grad(?:uate)?s?|campus\s+(?:hire|graduate|hiring)|college\s+grad(?:uate)?s?|graduate\s+(?:engineer|trainee|analyst|developer|software|program|scheme|associate|technician)|early[- ]?career|entry[- ]?level|junior|jr\.?|trainee|apprentice(?:ship)?|(?:software|backend|frontend|full[- ]?stack|data|ml|ai|cloud|devops|qa|test|support|security|systems|network|platform)?\s*(?:engineer|developer|analyst|sde|swe)\s*(?:i|1|-i|-1)\b)\b/i;
const ENTRY_EVIDENCE = /\b(?:0\s*(?:-|–|—|to)\s*[12]\s*(?:years?|yrs?)|entry[- ]?level(?!\s+(?:certificat\w*|skills?|courses?|knowledge|training)\b)|new\s*grad(?:uate)?|fresher|freshers|no\s+(?:prior\s+)?experience(?=\s+(?:is\s+)?(?:required|necessary|needed)|[.!;,]|$)|recent\s+grad(?:uate)?)\b/i;
const NEGATED_EARLY_CAREER = /\bnot\s+(?:intended\s+for|designed\s+for|meant\s+for|for|suitable\s+for|open\s+to|an?)\s+(?:[^.\n]{0,60}\b)?(?:intern(?:ship)?s?|new\s*grad(?:uate)?s?|entry[- ]?level|freshers?)\b/i;

const FRESHERS_EXCLUDED = /\b(?:no (?:freshers?|new graduates?)|(?:freshers?|new graduates?) (?:are )?not (?:eligible|accepted|allowed)|(?:freshers?|new graduates?) (?:need not|should not|do not) apply)\b/i;
const FRESHERS_WELCOME = /\b(?:freshers?|(?:new|recent|fresh) graduates?) (?:are )?(?:also )?(?:welcomed?|eligible|encouraged|can apply)\b/i;

// Use the lower bound of a range, and keep contract or course lengths separate
// from experience. Some employer pages have no structured experience fields.
function requiredYears(text) {
  let minimum = 0;
  const years = /\b(\d{1,2})\s*(?:\+|(?:[-–—]|to)\s*\d+)?\s*(?:years?|yrs?)\b/gi;
  for (const match of text.matchAll(years)) {
    const lower = Number(match[1]);
    if (lower <= minimum) continue;
    const before = text.slice(Math.max(0, match.index - 45), match.index);
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 65);
    if (/\b(?:up to|at most|less than)\s*$/i.test(before)) continue;
    if ((/\b(?:minimum(?: of)?|at least|requires?)\s*[:–—-]?\s*$/i.test(before) &&
         !/^\s+(?:of )?(?:study|education|college|university|degree|course|program|training)\b/i.test(after)) ||
        /\b(?:experience|exp\.?)\s*(?:required\s*)?[:–—-]\s*$/i.test(before) ||
        /^['’]?\s+(?:[\w-]+\s+){0,6}(?:experience|exp)\b/i.test(after) ||
        (/^\s+in\b/i.test(after) && (match[0].includes('+') || /\b(?:minimum(?: of)?|at least|must have|requires?)\s*$/i.test(before)))) {
      minimum = lower;
    }
  }
  return minimum;
}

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

  if (/^(?:senior|mid[-_ ]?senior(?:[-_ ]?level)?|executive|director)$/i.test(record.experience_level || '')) return null;
  if (EXCLUDED_PROGRAM_STAFF.test(title)) return null;
  if (EXCLUDED_ROLE_TITLE.test(title)) return null;
  if (EXCLUDED_MANAGER.test(title) && !isInternTitle) return null;
  if (EXCLUDED_SENIOR_ROMAN.test(title) && !isInternTitle) return null;

  const minYears = record.experience_min_years;
  const maxYears = record.experience_max_years;
  if (NEGATED_EARLY_CAREER.test(description) || NEGATED_EARLY_CAREER.test(title) ||
      FRESHERS_EXCLUDED.test(description) || FRESHERS_EXCLUDED.test(title)) return null;
  const minimum = Math.max(Number.isFinite(minYears) ? minYears : 0, requiredYears(description), requiredYears(title));
  if (minimum >= 2) return null;

  if (isInternTitle || isInternType) return 'internship';

  // Some careers pages put the required experience directly in the title.
  // A junior role with a positive lower bound is not entry-level for a fresher.
  if (/\b[1-9]\d*\s*(?:\+|[-–—]\s*\d+|to\s+\d+)?\s*(?:years?|yrs?)\b/i.test(
    title.replace(/\b0\s*(?:[-–—]|to)\s*\d+\s*(?:years?|yrs?)\b/gi, ''))) return null;

  const hasExplicitFresherTitle = FRESHER_TITLE.test(title);
  const isGraduateOrFresherType = record.job_type === 'fresher' || record.job_type === 'graduate' || record.experience_level === 'fresher';

  // A minimum of one year excludes most graduates unless explicitly welcomed.
  const priorEmployment = /\bproven (?:professional |work )?experience [^.\n]{0,60}\bas an? [a-z]/i.test(description);
  if ((minimum >= 1 || priorEmployment) && !FRESHERS_WELCOME.test(description)) return null;
  if (hasExplicitFresherTitle || isGraduateOrFresherType) return 'fresher';
  if (Number.isFinite(maxYears) && maxYears > 2) {
    return null;
  }

  if ((minYears === 0 && (maxYears == null || maxYears <= 2)) || ENTRY_EVIDENCE.test(description) || FRESHERS_WELCOME.test(description)) {
    return 'fresher';
  }

  return null;
}

const QUERY_SYNONYMS = [
  [/\bsde\b/g, 'software engineer'],
  [/\bswe\b/g, 'software engineer'],
  [/\bml\b/g, 'machine learning'],
  [/\bai\b/g, 'artificial intelligence'],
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

function expandTerms(raw) {
  let text = String(raw || '').toLowerCase().replace(/[^\p{L}\p{N}\s.+#-]/gu, ' ').replace(/\s+/g, ' ').trim();
  for (const [pattern, replacement] of QUERY_SYNONYMS) {
    text = text.replace(pattern, replacement);
  }
  return text;
}

export function normalizeSearchTerms(raw = '') {
  const text = expandTerms(raw);
  if (!text) return [];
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
  // Expand acronyms in both the query and the listing. A substring such as
  // "ai" inside "trainee" must not count as a match for the role.
  const acronym = /\b(?:ai|ml|sde|swe|fde|hr|it|ui|ux|qa)\b/i;
  if (!acronym.test(query)) {
    if (title.includes(query)) return 100;
    if (company.includes(query)) return 85;
  }
  const fields = [title, company, location, meta].map(field => field + ' ' + expandTerms(field));
  const weights = [25, 20, 12, 5];
  let score = 0;
  for (const term of terms) {
    const short = /^(?:hr|it|ui|ux|qa)$/.test(term);
    const index = fields.findIndex(field => short ? field.split(/[^a-z0-9]+/).includes(term) : field.includes(term));
    if (index < 0) return 0;
    score += weights[index];
  }
  return score;
}
