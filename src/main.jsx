import React, { memo, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ExternalLink, Radar, Search } from 'lucide-react';
import { scoreRoleMatch } from '../shared/early-career.js';
import './app.css';

const LETTERS = '#ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const initial = name => name.normalize('NFD')[0]?.toUpperCase().match(/^[A-Z]$/)?.[0] || '#';

async function get(url, signal) {
  const response = await fetch(url, { signal });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed.');
  return data;
}

function date(value) {
  return value && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value))
    : 'Not provided';
}

function LinkButton({ href, children, primary = false }) {
  if (!href || !/^https?:\/\//i.test(href)) return null;
  return <a className={'link-button' + (primary ? ' primary' : '')} href={href} target="_blank" rel="noreferrer">{children} <ExternalLink size={13}/></a>;
}

function Role({ job }) {
  return <article className="job">
    <div className="job-heading"><strong>{job.title}</strong><span className="tag">{job.roleType === 'internship' ? 'Internship' : 'Fresher'}</span></div>
    <p>{job.location || 'Location not provided'}{job.workMode === 'remote' && !/remote/i.test(job.location) && ' · Remote'}{job.deadline && ' · Deadline ' + date(job.deadline)}</p>
    {job.applyUrl ? <LinkButton href={job.applyUrl} primary>Apply for this role</LinkButton> : <p>Application link unavailable</p>}
  </article>;
}

function coverageLabel(company) {
  if (company.status === 'sync_failed') return 'Retry scheduled';
  if (company.status === 'monitored') {
    if (Date.now() - Date.parse(company.lastSuccessfulAt) >= 60000) return 'Update due';
    return company.lastCheckPartial ? 'Partial check' : 'Jobs checked';
  }
  if (company.status === 'careers_portal' && company.pageWatched) return 'Page changes only';
  if (!company.lastCheckedAt || company.status === 'pending_sync') return 'Queued';
  return 'Looking for a job source';
}

function CompanyRow({ company, number, searching }) {
  const [expanded, setExpanded] = useState(searching && company.roles.length > 0);
  const { roles } = company;
  const internships = roles.filter(role => role.roleType === 'internship').length;
  const freshers = roles.length - internships;
  return <div role="listitem" id={'employer-' + company.id} className="company">
    <button className="row" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
      <span className="position" aria-hidden="true">{number}</span>
      <span className="employer">{company.name}</span>
      {roles.length ? <>
        {internships > 0 && <span className="intern-count">{internships} internship{internships !== 1 && 's'}</span>}
        {freshers > 0 && <span className="grad-count">{freshers} fresher{freshers !== 1 && 's'}</span>}
      </> : <span className={'state ' + company.status}>{coverageLabel(company)}</span>}
      <span aria-hidden="true" className="chevron"/>
    </button>
    {expanded && <div className="roles">
      <div className="links">
        <span>{coverageLabel(company)}</span>
        <LinkButton href={company.website}>Website</LinkButton>
        <LinkButton href={company.careersUrl}>Careers</LinkButton>
      </div>
      {company.lastCheckedAt && company.lastCheckedAt !== company.lastSuccessfulAt &&
        <p>Last attempt · {new Date(company.lastCheckedAt).toLocaleString()}</p>}
      {company.lastSuccessfulAt && <p>Last India job check · {new Date(company.lastSuccessfulAt).toLocaleString()}{company.lastCheckPartial && ' · Partial listing check'}</p>}
      {company.nextCheckAt && <p>Next attempt · {Date.parse(company.nextCheckAt) <= Date.now() ? 'Queued' : new Date(company.nextCheckAt).toLocaleString()}</p>}
      {company.status === 'sync_failed' && company.lastError && <p>Last attempt failed · {company.lastError}</p>}
      {!roles.length && <p>{company.status === 'monitored' ? 'No matching openings in the India listings checked.' : 'India openings could not be confirmed. Check the employer’s careers page.'}</p>}
      {roles.map(job => <Role key={job.id} job={job}/>)}
    </div>}
  </div>;
}

// Keep every company name in the document, including during background
// refreshes. Off-screen groups skip layout and painting until needed.
const Directory = memo(function Directory({ results, query }) {
  const groups = [];
  for (let start = 0; start < results.length; start += 60) {
    const rows = results.slice(start, start + 60);
    groups.push(<div className="directory-group" key={start} role="presentation"
        style={{'--group-height': rows.length * 49 + 'px'}}>
      {rows.map((company, i) => <CompanyRow key={company.id} company={company}
        number={start + i + 1} searching={Boolean(query)}/>)}
    </div>);
  }
  return <div role="list" aria-label="Companies checked for India jobs" className="company-list">{groups}</div>;
});

function JumpToCompany({ results }) {
  const starts = useMemo(() => {
    const map = new Map();
    for (const row of results) {
      const key = initial(row.name);
      if (!map.has(key)) map.set(key, row.id);
    }
    return map;
  }, [results]);
  function jump(event) {
    const row = document.getElementById('employer-' + event.target.value);
    if (!row) return;
    row.scrollIntoView({block:'start'});
    row.querySelector('button')?.focus({preventScroll:true});
  }
  return <select aria-label="Jump to companies by first letter" value="" onChange={jump}>
    <option disabled value="">Jump to A–Z</option>
    {LETTERS.filter(letter => starts.has(letter)).map(letter =>
      <option key={letter} value={starts.get(letter)}>{letter}</option>)}
  </select>;
}

function App() {
  const [input, setInput] = useState('');
  const [alphabetical, setAlphabetical] = useState(false);
  const [companies, setCompanies] = useState([]);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function refresh() {
      try {
        const [data, monitor] = await Promise.all([
          get('/api/companies?limit=all&includeRoles=yes', controller.signal),
          get('/api/status', controller.signal),
        ]);
        setCompanies(data.items);
        setStatus(monitor);
        setError('');
      } catch (err) {
        if (!controller.signal.aborted) setError('Monitor unavailable. Retrying automatically.');
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 30000);
      }
    }
    refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);

  const query = useDeferredValue(input.trim().toLowerCase());
  const results = useMemo(() => {
    if (!query) {
      if (!alphabetical) return companies;
      const collator = new Intl.Collator('en', {sensitivity:'base', numeric:true});
      return [...companies].sort((a,b) => initial(a.name).localeCompare(initial(b.name)) ||
        collator.compare(a.name, b.name));
    }
    const internships = /\bintern(?:s|ships?)?\b/.test(query);
    const freshers = /\b(?:freshers?|new grads?|entry[- ]level)\b/.test(query);
    const terms = query.replace(/\b(?:intern(?:s|ships?)?|freshers?|new grads?|entry[- ]level)\b/g, '').trim();
    const matches = [];
    for (const company of companies) {
      const roles = company.roles.filter(role =>
        (internships === freshers || role.roleType === (internships ? 'internship' : 'fresher')) &&
        scoreRoleMatch({ ...role, companyName: company.name }, terms) > 0);
      const nameMatch = !internships && !freshers && company.name.toLowerCase().includes(query) &&
        (!/^(?:ai|ml|sde|swe|fde|it|hr|qa|ui|ux)$/.test(query) ||
          company.name.toLowerCase().split(/[^a-z0-9]+/).includes(query));
      if (roles.length || nameMatch) {
        matches.push({ ...company, roles });
      }
    }
    return matches.sort((a, b) => b.roles.length - a.roles.length);
  }, [query, companies, alphabetical]);

  const roleCount = results.reduce((sum, row) => sum + row.roles.length, 0);
  const coverage = status?.coverage;
  const checks = status?.checks;
  const online = !error && status?.monitoringEnabled && Date.now() - Date.parse(status.worker?.lastTickAt) < 30000;
  return <main className="shell">
    <header className="header">
      <div className="brand"><span className="brand-icon"><Radar size={23}/></span><div><h1>InternRadar</h1><p>Internships and fresher roles across India</p></div></div>
      <div className="indicator"><i className={online ? 'on' : ''}/>{online ? 'Monitor running' : error ? 'Offline' : !status ? 'Connecting' : status.monitoringEnabled ? 'Waiting for monitor' : 'Monitor paused'}</div>
    </header>
    <div className="controls">
      <div className="search-box"><Search size={22}/>
        <input aria-label="Search internships and fresher roles" type="search" maxLength={160} value={input}
          onChange={e => { setInput(e.target.value); window.scrollTo(0, 0); }}
          placeholder="Search by role, company or Indian city"/>
      </div>
      {!query && <select aria-label="Company order" value={alphabetical ? 'alpha' : 'openings'}
        onChange={e => { setAlphabetical(e.target.value === 'alpha'); window.scrollTo(0, 0); }}>
        <option value="openings">Openings first</option><option value="alpha">Company A–Z</option>
      </select>}
      {!query && alphabetical && <JumpToCompany results={results}/>}
    </div>
    {coverage && checks && <details className="coverage">
      <summary>{coverage.scheduled.toLocaleString()} companies scheduled for India · {checks.successfulLastHour.toLocaleString()} checked for jobs in the past hour</summary>
      <p>{(checks.successfulLastHour - checks.partialLastHour).toLocaleString()} full feed checks and {checks.partialLastHour.toLocaleString()} partial checks in the past hour, counted once per company.</p>
      <p>{checks.successfulLastMinute.toLocaleString()} of {status.totalCompanies.toLocaleString()} companies had a successful job check in the last minute.</p>
      <p>{checks.attemptedLastMinute.toLocaleString()} companies had a check or discovery attempt. {checks.partialLastMinute.toLocaleString()} successful checks covered partial listings.</p>
      <p>{status.discoveredPortalsCount.toLocaleString()} companies have careers links. {status.companiesWithOpenings.toLocaleString()} companies have openings in India.</p>
      {checks.everyMinute == null
        ? <p>Measuring repeat coverage · {checks.minutes.length} of 3 minutes complete</p>
        : <p>Successful checks in the last three complete minutes · {checks.minutes.map(m => m.successful.toLocaleString()).join(' / ')}. {checks.everyMinute.toLocaleString()} companies had a successful check in all three.</p>}
      <p>{coverage.pending.toLocaleString()} queued · {coverage.pageOnly.toLocaleString()} page changes only · {coverage.unresolved.toLocaleString()} without a confirmed source · {coverage.failed.toLocaleString()} retrying · {coverage.overdue.toLocaleString()} overdue</p>
      <p>One minute is the target. Slow sites and rate limits can delay checks.</p>
      <a href="/api/coverage.csv" download>Download company report (CSV)</a>
    </details>}
    <div className="list-title" aria-live="polite">
      <h2>{query ? 'Search results' : 'All companies'}</h2>
      <span>{status ? results.length.toLocaleString() + (results.length === 1 ? ' company · ' : ' companies · ') + roleCount.toLocaleString() + (roleCount === 1 ? ' role in India' : ' roles in India') : error ? '' : 'Loading…'}</span>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {results.length > 0 && <Directory key={query} results={results} query={query}/>}
    {status && !results.length && <p className="empty">No matches. Try “internship”, “fresher” or a company name.</p>}
    <p className="note">Only India-based roles and remote jobs open to applicants in India are shown. Check the employer’s page for availability, especially when a retry is pending.</p>
  </main>;
}

createRoot(document.getElementById('root')).render(<App/>);
