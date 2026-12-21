import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ChevronDown, ChevronLeft, ChevronRight, ExternalLink, Radar, Search } from 'lucide-react';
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
    <p>{job.location || 'Location not provided'} · Deadline {date(job.deadline)}</p>
    {job.applyUrl ? <LinkButton href={job.applyUrl} primary>Apply for this role</LinkButton> : <p>Application link unavailable</p>}
  </article>;
}

function coverageLabel(company) {
  if (company.status === 'sync_failed') return 'Retry scheduled';
  if (company.status === 'monitored') return Date.now() - Date.parse(company.lastSuccessfulAt) < 3600000 ? 'Jobs checked' : 'Update due';
  if (company.status === 'careers_portal' && company.pageWatched) return 'Page changes only';
  if (!company.lastCheckedAt || company.status === 'pending_sync') return 'Queued';
  return 'Looking for a job source';
}

function CompanyRow({ company, searchResults }) {
  const [expanded, setExpanded] = useState(false);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!expanded || searchResults) return;
    const controller = new AbortController();
    get('/api/companies/' + encodeURIComponent(company.id), controller.signal)
      .then(data => { setDetail(data); setError(''); })
      .catch(err => { if (err.name !== 'AbortError') setError(err.message); });
    return () => controller.abort();
  }, [expanded, searchResults, company.id, company.lastCheckedAt, company.activeRoleCount]);
  const roles = searchResults ? company.roles : expanded ? detail?.roles : [];
  return <li className="company">
    <div className="company-row">
      <div className="company-title">
        {searchResults ? <h2>{company.name}</h2> : <button className="name-button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
          {company.name} <ChevronDown size={17} className={expanded ? 'rotated' : ''}/>
        </button>}
        <p>{coverageLabel(company)}{searchResults ? ' · ' + company.roles.length + ' matching' : company.activeRoleCount ? ' · ' + company.activeRoleCount + ' openings' : ''}</p>
      </div>
      <div className="links">
        <LinkButton href={company.website}>Website</LinkButton>
        {company.careersUrl ? <LinkButton href={company.careersUrl}>Careers</LinkButton> : <span className="unavailable">Careers link unavailable</span>}
      </div>
    </div>
    {(searchResults || expanded) && <div className="roles">
      {company.lastSuccessfulAt && <p>Last job check · {new Date(company.lastSuccessfulAt).toLocaleString()}</p>}
      {company.pageChangedAt && <p>Career page changed · {new Date(company.pageChangedAt).toLocaleString()}</p>}
      {!searchResults && company.nextCheckAt && <p>{Date.parse(company.nextCheckAt) <= Date.now() ? 'Waiting for a worker' : 'Next attempt · ' + new Date(company.nextCheckAt).toLocaleString()}</p>}
      {error && <p className="error">{error}</p>}
      {!roles && !error && <p>Loading roles…</p>}
      {roles?.length ? roles.map(job => <Role key={job.id} job={job}/>) : roles && <p>No verified open internships or fresher roles found.</p>}
    </div>}
  </li>;
}

function App() {
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [region, setRegion] = useState('all');
  const [kind, setKind] = useState('directory');
  const showRoles = kind !== 'companies' && (Boolean(query) || kind !== 'directory' || region === 'india');
  const [page, setPage] = useState(1);
  const requestKey = JSON.stringify([query, region, kind, page]);
  const [response, setResult] = useState(null);
  const result = response?.key === requestKey ? response.data : null;
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (input.trim() === query) return;
    const timer = setTimeout(() => { setQuery(input.trim()); setPage(1); }, 250);
    return () => clearTimeout(timer);
  }, [input, query]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
    let endpoint;
    if (showRoles) {
      endpoint = '/api/roles';
      params.set('q', query);
      params.set('roleType', kind === 'directory' ? 'all' : kind);
      params.set('group', 'company');
      if (region === 'india') params.set('country', 'India');
    } else {
      endpoint = '/api/companies';
      params.set('sort', 'alpha');
      if (query) params.set('q', query);
      if (region === 'india') params.set('filter', 'india');
    }
    setLoading(true);
    async function refresh() {
      try {
        const [data, monitor] = await Promise.all([
          get(endpoint + '?' + params, controller.signal),
          get('/api/status', controller.signal),
        ]);
        if (!controller.signal.aborted) { setResult({ key: requestKey, data }); setStatus(monitor); setError(''); }
      } catch (err) {
        if (err.name !== 'AbortError') { setStatus(null); setResult(null); setError('Local monitor unavailable. Retrying automatically.'); }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void refresh();
    const timer = setInterval(refresh, 30_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [query, region, page, showRoles, kind, requestKey]);

  const coverage = status?.coverage;
  const online = status?.monitoringEnabled && Date.now() - Date.parse(status.worker?.lastTickAt) < 30000;
  const pages = Math.max(1, Math.ceil((result?.total || 0) / PAGE_SIZE));
  return <main className="shell">
    <header className="header">
      <div className="brand"><span className="brand-icon"><Radar size={23}/></span><div><h1>InternRadar</h1><p>Internships and fresher roles</p></div></div>
      <div className="indicator"><i className={online ? 'on' : ''}/>{online ? 'Monitor running' : error ? 'Offline' : !status ? 'Connecting' : status.monitoringEnabled ? 'Waiting for monitor' : 'Monitor paused'}</div>
    </header>
    {coverage && <details className="coverage">
      <summary>{coverage.scheduled.toLocaleString()} companies scheduled · {coverage.current.toLocaleString()} job sources checked in the last hour</summary>
      <p>{coverage.pending.toLocaleString()} queued · {coverage.pageOnly.toLocaleString()} page changes only · {coverage.unresolved.toLocaleString()} without a confirmed source · {coverage.failed.toLocaleString()} retrying · {coverage.overdue.toLocaleString()} overdue</p>
      <p>Job checks and website discovery run separately. A page change alone does not confirm an opening.</p>
      {online && status.worker.activeNames?.length > 0 && <p className="workers">Checking now · {status.worker.activeNames.join(' · ')}</p>}
    </details>}
    <div className="controls">
      <div className="search-box"><Search size={19}/><label className="sr-only" htmlFor="search">{kind === 'companies' ? 'Find a company' : 'Search roles'}</label>
        <input id="search" type="search" value={input} onChange={e => setInput(e.target.value)} placeholder={kind === 'companies' ? 'Company name' : 'Search roles or companies'}/>
      </div>
      <label className="region"><span className="sr-only">Show</span><select value={kind} onChange={e => { setKind(e.target.value); setPage(1); }}>
        <option value="directory">{query || region === 'india' ? 'All matching roles' : 'All companies'}</option>
        <option value="companies">Find a company</option>
        <option value="all">All openings</option><option value="internship">Internships</option><option value="fresher">Freshers</option>
      </select></label>
      <label className="region">Region <select value={region} onChange={e => { setRegion(e.target.value); setPage(1); }}><option value="all">Global</option><option value="india">India</option></select></label>
    </div>
    <div className="list-title"><h2>{showRoles ? 'Matching companies' : 'Company directory'}</h2>
      <span>{loading ? 'Loading…' : (result?.total || 0).toLocaleString() + ' companies'}{showRoles && !loading && result?.roleTotal != null ? ' · ' + result.roleTotal.toLocaleString() + ' roles' : ''}</span>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {!loading && result?.items?.length > 0 && <ul className="company-list">
      {result.items.map(company => <CompanyRow key={company.id + ':' + query} company={company} searchResults={showRoles}/>)}
    </ul>}
    {!loading && !error && result && !result.items.length && <p className="empty">{showRoles ? 'No matching openings yet. Choose “Find a company” to see its monitoring status.' : 'No matching companies.'}</p>}
    <div className="pagination">
      <button disabled={page <= 1} onClick={() => { setPage(page - 1); window.scrollTo(0, 0); }}><ChevronLeft size={16}/> Previous</button>
      <span>Page {page} of {pages}</span>
      <button disabled={page >= pages} onClick={() => { setPage(page + 1); window.scrollTo(0, 0); }}>Next <ChevronRight size={16}/></button>
    </div>
    <p className="note">Listings come from public career sources. Check the employer’s page for availability, especially when a retry is pending.</p>
  </main>;
}

createRoot(document.getElementById('root')).render(<App/>);
