import React, { useEffect, useState } from "react";
import { Building2, CircleAlert, Clock3, MapPin, Radar, Search, X } from "lucide-react";
import { dateTime, Link, Monogram, officialUrl, relativeTime, usePlatform, useResource } from "./platform-ui.jsx";
import "./public-search.css";

const COMPANIES_PER_PAGE = 24;
const JOBS_PER_PAGE = 12;
const REFRESH_MS = 60_000;
const STATUS_LABELS = {
  active_monitoring: "Monitoring",
  pending_verification: "Awaiting verification",
  sync_failed: "Check failed",
  disabled: "Monitoring paused",
  discovered: "No verified feed",
  discovery_queued: "Feed lookup queued",
  discovery_running: "Finding career feed",
  unsupported: "Unsupported career feed",
  needs_review: "Feed needs review",
  discovery_failed: "Feed lookup failed",
  monitoring_unknown: "Status unavailable",
};
const TYPE_LABELS = { internship: "Internship", fresher: "Fresher", graduate: "Graduate program" };

function routeWithParams(path, params) {
  const query = new URLSearchParams(params).toString();
  return query ? `${path}?${query}` : path;
}

function CheckTime({ value, label }) {
  if (!Number.isFinite(Date.parse(value))) return null;
  return <span className="public-check-time">
    <Clock3 size={14} aria-hidden="true" />
    {label} <time dateTime={value} title={dateTime(value, { year: "numeric", hour: "numeric", minute: "2-digit" })}>
      {relativeTime(value).toLowerCase()}
    </time>
  </span>;
}

function MonitoringStatus({ status }) {
  return <span className="public-monitor-status" data-status={status}>{STATUS_LABELS[status] || "Status unavailable"}</span>;
}

function publicWebsite(value) {
  const href = officialUrl(value);
  if (!href) return null;
  const hostname = new URL(href).hostname.replace(/\.$/, "");
  const hasWebHostname = /^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z][a-z\d-]+$/i.test(hostname) &&
    !/\.(?:localhost|local|internal|test|invalid|example|home\.arpa|onion|lan)$/i.test(hostname);
  return hasWebHostname ? href : null;
}

function PublicError({ message, retry }) {
  return <div className="public-error" role="alert">
    <CircleAlert size={19} aria-hidden="true" /><p>{message}</p>
    <button type="button" className="public-secondary" onClick={retry}>Retry</button>
  </div>;
}

function ResultsNavigation({ data, onPage, label }) {
  if (!data) return null;
  const { page = 1, pageSize, total } = data;
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  if (lastPage === 1 && page === 1) return null;
  return <nav className="public-pagination" aria-label={label}>
    <span>Page {page.toLocaleString()} of {lastPage.toLocaleString()}</span>
    <div>
      <button type="button" className="public-secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
      <button type="button" className="public-secondary" disabled={page >= lastPage} onClick={() => onPage(page + 1)}>Next</button>
    </div>
  </nav>;
}

function CompanyDirectory({ resource, onPage }) {
  const { data, error, loading, reload } = resource;
  const items = data?.items || [];
  return <section className="public-results" aria-labelledby="public-results-title">
    <div className="public-results-heading">
      <div>
        <h2 id="public-results-title" tabIndex={-1}>Company directory</h2>
        <p>Choose a company to see its internships and fresher roles.</p>
      </div>
      {data && <span className="public-total" role="status">{data.total.toLocaleString()} companies</span>}
    </div>
    {error && <PublicError message={error} retry={reload} />}
    {loading && !data && <p role="status" className="public-empty">Loading companies…</p>}
    {data && !items.length && <p className="public-empty">No companies on this page.</p>}
    {!!items.length && <ul className="public-company-grid">
      {items.map((company) => <li key={company.id} className="public-company-card">
        <Link className="public-company-link" to={`/companies/${encodeURIComponent(company.id)}`}>
          <Monogram text={company.name} />
          <span><strong>{company.name}</strong>{company.country && <small>{company.country}</small>}</span>
        </Link>
        <div className="public-company-status">
          <MonitoringStatus status={company.status} />
          <CheckTime value={company.lastCheckedAt} label="Checked" />
        </div>
      </li>)}
    </ul>}
    <ResultsNavigation data={data} onPage={onPage} label="Company directory pages" />
  </section>;
}

function roleType(job) {
  const type = TYPE_LABELS[job.opportunity_type || job.job_type];
  if (type) return type;
  if (job.opportunityType === "Internship") return "Internship";
  if (job.opportunityType === "Fresher Job") return "Fresher";
  return null;
}

function RoleCard({ job }) {
  const company = job.company_name || job.company;
  const location = job.location_text || job.location || [job.city, job.state, job.country].filter(Boolean).join(", ");
  const application = officialUrl(job.application_url || job.applyUrl);
  return <li className="public-role-card">
    <Monogram text={company} />
    <div className="public-role-content">
      <span className="public-role-type">{roleType(job)}</span>
      <h3>{job.title}</h3>
      {company && (job.company_id
        ? <Link className="public-role-company" to={`/companies/${encodeURIComponent(job.company_id)}`}>{company}</Link>
        : <span className="public-role-company">{company}</span>)}
      <div className="public-role-meta">
        {location && location !== "Not specified" && <span><MapPin size={15} aria-hidden="true" />{location}</span>}
        <CheckTime value={job.last_verified_at || job.lastCheckedAt} label="Verified" />
      </div>
    </div>
    {application && <a className="public-primary public-apply" href={application} target="_blank" rel="noopener noreferrer" aria-label={`Apply for ${job.title} at ${company || "the employer"} (opens in a new tab)`}>Apply</a>}
  </li>;
}

function OpenRoles({ resource, term, scoped, company, onPage }) {
  const { data, error, loading, reload } = resource;
  const items = (data?.items || []).filter(roleType);
  const waitingForFeed = scoped && company && !company.lastSynchronized;
  return <section className="public-results" aria-labelledby="public-results-title">
    <div className="public-results-heading">
      <div>
        <h2 id="public-results-title" tabIndex={-1}>{term ? "Search results" : "Open roles"}</h2>
        {term && <p>Results for “{term}”</p>}
      </div>
      {data && <span className="public-total" role="status">{data.total.toLocaleString()} {data.total === 1 ? "opening" : "openings"}</span>}
    </div>
    {error && <PublicError message={error} retry={reload} />}
    {loading && !data && <p role="status" className="public-empty">Loading open roles…</p>}
    {data && !items.length && <div className="public-empty">
      <h3>{waitingForFeed ? "Verified listings are unavailable for this company." :
        `No internships or fresher roles found${scoped && !term ? " at this company" : ""}.`}</h3>
      {term && !waitingForFeed && <p>Try a different job title, skill, or company name.</p>}
    </div>}
    {!!items.length && <ul className="public-role-list">{items.map((job) => <RoleCard key={job.id} job={job} />)}</ul>}
    <ResultsNavigation data={data} onPage={onPage} label="Open roles pages" />
  </section>;
}

export function PublicSearch({ companyId }) {
  const { location, navigate } = usePlatform();
  const params = new URLSearchParams(location.search);
  const term = (params.get("q") || "").trim().slice(0, 160);
  const page = Math.max(1, Math.min(10_000, Number.parseInt(params.get("page"), 10) || 1));
  const browsingRoles = Boolean(companyId || location.pathname.replace(/\/$/, "") === "/jobs" || term);
  const [draft, setDraft] = useState(term);

  useEffect(() => setDraft(term), [term]);

  const companyPath = companyId ? `/companies/${companyId}` : null;
  const profile = useResource(companyPath ? `/api/global${companyPath}` : null, undefined, REFRESH_MS);
  const directoryParams = { page, limit: COMPANIES_PER_PAGE };
  const jobParams = { scope: "early-career", page, limit: JOBS_PER_PAGE, ...(term && { q: term }) };
  const directory = useResource(browsingRoles ? null : routeWithParams("/api/global/companies", directoryParams), undefined, REFRESH_MS);
  const rolesPath = companyPath ? `/api/global${companyPath}/jobs` : "/api/global/jobs";
  const roles = useResource(browsingRoles ? routeWithParams(rolesPath, jobParams) : null, undefined, REFRESH_MS);
  const verifiedSource = profile.data?.sources?.find((source) => source.is_verified);
  const careerPage = publicWebsite(verifiedSource?.career_url) ||
    (profile.data?.official_verified_at ? publicWebsite(profile.data.careers_url) : null);
  const companyWebsite = careerPage || publicWebsite(profile.data?.website);

  function submit(value) {
    const path = companyPath || "/jobs";
    navigate(routeWithParams(path, value ? { q: value } : {}), { preserveScroll: true });
  }

  function changePage(next) {
    const path = companyPath || (browsingRoles ? "/jobs" : "/companies");
    navigate(routeWithParams(path, { ...(term && { q: term }), ...(next > 1 && { page: next }) }), { preserveScroll: true });
    const heading = document.getElementById("public-results-title");
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "start" });
  }

  return <div className="ir-public">
    <a className="ir-skip" href="#app-main">Skip to content</a>
    <header className="public-header">
      <div className="public-wrap public-header-content">
        <Link className="public-brand" to="/"><span><Radar size={22} aria-hidden="true" /></span>InternRadar</Link>
        <nav aria-label="Main navigation">
          <Link to="/companies" aria-current={!browsingRoles || companyPath ? "page" : undefined}>Companies</Link>
          <Link to="/jobs" aria-current={browsingRoles && !companyPath ? "page" : undefined}>Open roles</Link>
        </nav>
      </div>
    </header>
    <main id="app-main" tabIndex={-1}>
      <div className="public-hero">
        <div className="public-wrap public-hero-content">
          <h1>{companyPath ? profile.data?.name || "Company openings" : "Find internships and fresher roles"}</h1>
          {companyPath ? <div className="public-profile-meta">
            {profile.data?.country && <span><Building2 size={16} aria-hidden="true" />{profile.data.country}</span>}
            {profile.data && <MonitoringStatus status={profile.data.status} />}
            <CheckTime value={profile.data?.lastCheckedAt || profile.data?.lastSynchronized} label={profile.data?.lastCheckedAt ? "Checked" : "Last successful check"} />
            {companyWebsite && <a href={companyWebsite} target="_blank" rel="noopener noreferrer">{careerPage ? "Careers site" : "Company website"}</a>}
          </div> : <p>Find open roles from company career sites and apply directly with the employer.</p>}
          <form className="public-search" role="search" onSubmit={(event) => { event.preventDefault(); submit(draft.trim()); }}>
            <Search size={21} aria-hidden="true" />
            <label htmlFor="public-role-search" className="ir-sr-only">Search internships and fresher roles</label>
            <input type="search" id="public-role-search" placeholder={companyPath ? "Search this company’s open roles" : "Job title, skill, or company"} autoComplete="off" maxLength={160} value={draft} onChange={(event) => setDraft(event.target.value)} />
            {draft && <button className="public-clear" type="button" aria-label="Clear search" onClick={() => {
              setDraft("");
              if (term) submit("");
              document.getElementById("public-role-search")?.focus();
            }}><X size={18} aria-hidden="true" /></button>}
            <button type="submit" className="public-primary">Search</button>
          </form>
        </div>
      </div>
      <div className="public-wrap public-body">
        {profile.error && <PublicError message={profile.error} retry={profile.reload} />}
        {browsingRoles ? <OpenRoles resource={roles} term={term} scoped={Boolean(companyId)} company={profile.data} onPage={changePage} />
          : <CompanyDirectory resource={directory} onPage={changePage} />}
      </div>
    </main>
  </div>;
}
