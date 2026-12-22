import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ChevronDown, ExternalLink, Radar, Search } from 'lucide-react';
import { scoreRoleMatch } from '../shared/early-career.js';
import './app.css';

const PAGE_SIZE = 40;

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
  if (company.status === 'monitored') return Date.now() - Date.parse(company.lastSuccessfulAt) < 60000 ? 'Jobs checked' : 'Update due';
  if (company.status === 'careers_portal' && company.pageWatched) return 'Page changes only';
  if (!company.lastCheckedAt || company.status === 'pending_sync') return 'Queued';
  return 'Looking for a job source';
}

function CompanyRow({ company }) {
  const [expanded, setExpanded] = useState(false);
  const { roles } = company;
  const internships = roles.filter(role => role.roleType === 'internship').length;
  const freshers = roles.length - internships;
  return <li className="company">
    <button className="row" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
      <span className="employer">{company.name}</span>
      {roles.length ? <>
        {internships > 0 && <span className="intern-count">{internships} internship{internships !== 1 && 's'}</span>}
        {freshers > 0 && <span className="grad-count">{freshers} fresher{freshers !== 1 && 's'}</span>}
      </> : <span className="state">{coverageLabel(company)}</span>}
      <ChevronDown size={16} className={expanded ? 'rotated' : ''}/>
    </button>
    {expanded && <div className="roles">
      <div className="links">
        <span>{coverageLabel(company)}</span>
        <LinkButton href={company.website}>Website</LinkButton>
        <LinkButton href={company.careersUrl}>Careers</LinkButton>
      </div>
      {company.lastSuccessfulAt && <p>Last job check · {new Date(company.lastSuccessfulAt).toLocaleString()}{company.lastCheckPartial && ' · Partial listing check'}</p>}
      {company.nextCheckAt && <p>Next attempt · {Date.parse(company.nextCheckAt) <= Date.now() ? 'Queued' : new Date(company.nextCheckAt).toLocaleString()}</p>}
      {company.status === 'sync_failed' && company.lastError && <p>Last attempt failed · {company.lastError}</p>}
      {!roles.length && <p>No confirmed openings in India yet.</p>}
      {roles.map(job => <Role key={job.id} job={job}/>)}
    </div>}
  </li>;
}

function App() {
  const [input, setInput] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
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

  const query = input.trim().toLowerCase();
  const results = useMemo(() => {
    if (!query) return companies;
    const internships = /\bintern(?:s|ships?)?\b/.test(query);
    const freshers = /\b(?:freshers?|new grads?|entry[- ]level)\b/.test(query);
    const terms = query.replace(/\b(?:intern(?:s|ships?)?|freshers?|new grads?|entry[- ]level)\b/g, '').trim();
    const matches = [];
    for (const company of companies) {
      const roles = company.roles.filter(role =>
        (internships === freshers || role.roleType === (internships ? 'internship' : 'fresher')) &&
        scoreRoleMatch({ ...role, companyName: company.name }, terms) > 0);
      if (roles.length || (!internships && !freshers && company.name.toLowerCase().includes(query))) {
        matches.push({ ...company, roles });
      }
    }
    return matches.sort((a, b) => b.roles.length - a.roles.length);
  }, [query, companies]);

  const more = useRef(null);
  useEffect(() => {
    if (!more.current || !window.IntersectionObserver) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setLimit(n => n + PAGE_SIZE);
    }, { rootMargin: '500px' });
    observer.observe(more.current);
    return () => observer.disconnect();
  }, [limit, results.length]);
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
          onChange={e => { setInput(e.target.value); setLimit(PAGE_SIZE); }}
          placeholder="Search by role, company or Indian city"/>
      </div>
    </div>
    {coverage && checks && <details className="coverage">
      <summary>{checks.successfulLastMinute.toLocaleString()} of {status.totalCompanies.toLocaleString()} companies had a successful job check in the last minute</summary>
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
    <ul className="company-list">
      {results.slice(0, limit).map(company => <CompanyRow key={company.id + ':' + query} company={company}/>)}
    </ul>
    {status && !results.length && <p className="empty">No matches. Try “internship”, “fresher” or a company name.</p>}
    {results.length > limit && <button ref={more} className="more load" onClick={() => setLimit(limit + PAGE_SIZE)}>Show more companies</button>}
    <p className="note">Only India-based roles and remote jobs open to applicants in India are shown. Check the employer’s page for availability, especially when a retry is pending.</p>
  </main>;
}

createRoot(document.getElementById('root')).render(<App/>);
