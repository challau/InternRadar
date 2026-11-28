import React, { useEffect, useState } from "react";
import {
  ArrowLeft, ArrowRight, Bookmark, BriefcaseBusiness, Building2, Check, Clock3,
  Flag, MapPin, Search, SlidersHorizontal, X,
} from "lucide-react";
import {
  api, dateTime, Empty, ErrorBox, ExternalLink, label, Link, Monogram, PageHeading, Pagination,
  relativeTime, Skeleton, Status, usePlatform, useResource,
} from "./platform-ui.jsx";

const PAGE_SIZE = 12;
const PRESETS = [["Software Engineer Intern", "Software engineering"], ["AI Engineer", "AI engineering"], ["Backend Developer", "Backend"], ["Forward Deployed Engineer", "Forward deployed"]];
const FILTERS = [
  ["type", "Employment", [["internship", "Internship"], ["full_time", "Full-time"], ["part_time", "Part-time"], ["contract", "Contract"], ["graduate", "Graduate program"], ["apprenticeship", "Apprenticeship"], ["fresher", "Fresher"]]],
  ["category", "Category", [["software_engineering", "Software engineering"], ["ai_ml", "AI / ML"], ["backend", "Backend"], ["frontend", "Frontend"], ["full_stack", "Full stack"], ["data_science", "Data science"], ["devops", "DevOps"], ["cloud", "Cloud"], ["cybersecurity", "Cybersecurity"], ["fde", "Forward deployed"]]],
  ["work_mode", "Work arrangement", [["remote", "Remote"], ["hybrid", "Hybrid"], ["onsite", "On-site"]]],
  ["experience", "Experience", [["student", "Student"], ["fresher", "Fresher"], ["0-1", "0–1 years"], ["1-3", "1–3 years"], ["3+", "3+ years"]]],
  ["posted", "Posting date", [["24h", "Last 24 hours"], ["7d", "Last 7 days"], ["30d", "Last 30 days"]]],
];
const SORTS = [["relevance", "Relevance"], ["newest", "Newest posted"], ["verified", "Recently verified"]];

export const companyNameFor = (job) => job.company_name || job.company || "Company not specified";
const locationFor = (job) => job.location_text || job.location || [job.city, job.state, job.country].filter(Boolean).join(", ");
const verifiedAtFor = (job) => job.last_verified_at || job.lastCheckedAt;
const isActive = (job) => job.status ? job.status === "active" : Boolean(verifiedAtFor(job));
const canApply = (job) => {
  const verifiedAt = Date.parse(verifiedAtFor(job));
  return isActive(job) && verifiedAt >= Date.now() - 7 * 86_400_000 &&
    (!job.application_deadline || Date.parse(job.application_deadline) >= Date.now());
};

export function JobCard({ job }) {
  const { isSaved, toggleSaved, busy } = usePlatform();
  const saved = isSaved(job.id);
  const name = companyNameFor(job);
  const location = locationFor(job);
  const employment = job.employment_type || job.job_type || job.opportunityType;
  const details = `/jobs/${encodeURIComponent(job.id)}`;
  const tag = employment ? label(employment) : null;
  const jobType = job.job_type && job.job_type !== employment ? label(job.job_type) : null;

  return <article className="ir-job-card">
    <div className="ir-job-body">
      <Monogram text={name} />
      <div className="ir-job-main">
        <div className="ir-job-company">
          {job.company_id ? <Link to={`/companies/${encodeURIComponent(job.company_id)}`}>{name}</Link> : <span>{name}</span>}
          {canApply(job) ? <span className="ir-verified"><Check size={12} /> Verified</span> : job.status && <Status value={job.status} />}
        </div>
        <h2><Link to={details}>{job.title}</Link></h2>
        <div className="ir-job-meta">
          {location && <span><MapPin size={14} />{location}</span>}
          {job.country && !location?.toLowerCase().includes(job.country.toLowerCase()) && <span>{job.country}</span>}
          {job.posted_at && <span><Clock3 size={13} />Posted {dateTime(job.posted_at)}</span>}
          {verifiedAtFor(job) && <span title={dateTime(verifiedAtFor(job), {year:"numeric", hour:"numeric", minute:"2-digit"})}>Verified {relativeTime(verifiedAtFor(job)).toLowerCase()}</span>}
          {job.source_platform && <span>{label(job.source_platform)}</span>}
        </div>
        <div className="ir-tags">
          {tag && <span>{tag}</span>}
          {jobType && <span>{jobType}</span>}
          {job.work_mode && job.work_mode !== "unknown" && <span>{label(job.work_mode)}</span>}
          {job.experience_level && job.experience_level !== "unknown" && <span>{label(job.experience_level)}</span>}
        </div>
        {job.description && <p className="ir-job-preview">{job.description}</p>}
      </div>
    </div>
    <div className="ir-job-actions">
      <button className={`ir-icon-button ${saved ? "ir-icon-selected" : ""}`} aria-label={saved ? `Remove ${job.title} from saved jobs` : `Save ${job.title}`} title={saved ? "Remove from saved jobs" : "Save job"} aria-pressed={saved} disabled={busy === `saved:${job.id}`} onClick={() => toggleSaved(job)}><Bookmark size={17} /></button>
      <Link to={details} className="ir-button">View details <ArrowRight size={14} /></Link>
      {canApply(job) && <ExternalLink className="ir-button ir-button-primary" href={job.application_url || job.applyUrl}>Apply</ExternalLink>}
    </div>
  </article>;
}

export function JobList({ items = [], empty = "No openings found", children }) {
  return items.length ? <div className="ir-job-list">{items.map((job) => <JobCard key={job.id} job={job} />)}</div>
    : <Empty title={empty} icon={BriefcaseBusiness}>{children}</Empty>;
}

function CompanyFilter({ params, update }) {
  const [draft, setDraft] = useState(params.get("company_name") || "");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const active = params.get("company_id");
  const activeName = params.get("company_name");
  useEffect(() => setDraft(activeName || ""), [active, activeName]);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(draft.trim()), 250);
    return () => clearTimeout(timer);
  }, [draft]);
  const { data, loading } = useResource(open && query.length >= 2
    ? `/api/global/companies?q=${encodeURIComponent(query)}&limit=7` : null);
  return <div className="ir-company-filter" onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <label htmlFor="job-company">Company</label>
    <div className="ir-field ir-filter-input">
      <Building2 size={14} />
      <input id="job-company" value={draft} autoComplete="off" maxLength={120} placeholder="Any company" onFocus={() => setOpen(true)} onChange={(event) => {
        setDraft(event.target.value);
        if (active && !event.target.value) update({ company_id: "", company_name: "" });
        setOpen(true);
      }} onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }} />
      {draft && <button className="ir-icon-button" aria-label="Clear company filter" type="button" onClick={() => {
        setDraft(""); setOpen(false); update({ company_id: "", company_name: "" });
      }}><X size={13} /></button>}
    </div>
    {open && query.length >= 2 && <div className="ir-company-options">
      {loading ? <small>Searching companies…</small> : data?.items?.length ? data.items.map((company) =>
        <button type="button" key={company.id} onClick={() => {
          setDraft(company.name); setOpen(false); update({ company_id: company.id, company_name: company.name });
        }}>{company.name}{company.country && <small>{company.country}</small>}</button>
      ) : <Link to={`/companies?q=${encodeURIComponent(query)}`}>Search company directory <ArrowRight size={13} /></Link>}
    </div>}
  </div>;
}

function SearchFilters({ params, update }) {
  const [expanded, setExpanded] = useState(false);
  const filterCount = [...FILTERS.map(([key]) => key), "country", "city", "company_id", "graduation_year"].filter((key) => params.has(key)).length;
  return <div className="ir-filter-panel">
    <div className="ir-filter-heading">
      <button type="button" className="ir-button" aria-expanded={expanded} aria-controls="job-filters" onClick={() => setExpanded(!expanded)}><SlidersHorizontal size={15} /> Filters {filterCount > 0 && <span className="ir-counter">{filterCount}</span>}</button>
      {filterCount > 0 && <button type="button" className="ir-text-button" onClick={() =>
        update(Object.fromEntries([...FILTERS.map(([key]) => key), "country", "city", "company_id", "company_name", "graduation_year"].map((key) => [key, ""])))
      }>Clear filters</button>}
    </div>
    {expanded && <div className="ir-filter-grid" id="job-filters">
      {FILTERS.map(([key, title, options]) => <label key={key}>{title}
        <select value={params.get(key) || ""} onChange={(event) => update({ [key]: event.target.value })}>
          <option value="">Any {title.toLowerCase()}</option>
          {options.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select>
      </label>)}
      <label>Country
        <input value={params.get("country") || ""} placeholder="Any country" list="job-countries" maxLength={80} onChange={(event) => update({ country: event.target.value }, true)} />
        <datalist id="job-countries">{["India", "United States", "United Kingdom", "Canada", "Germany", "Singapore", "Australia", "Netherlands", "France", "Japan"].map((name) => <option key={name} value={name} />)}</datalist>
      </label>
      <label>City or region <input value={params.get("city") || ""} placeholder="Any city or region" maxLength={80} onChange={(event) => update({ city: event.target.value }, true)} /></label>
      <CompanyFilter params={params} update={update} />
      <label>Graduation year
        <select value={params.get("graduation_year") || ""} onChange={(event) => update({ graduation_year: event.target.value })}>
          <option value="">Any graduation year</option>
          {Array.from({ length: 16 }, (_, offset) => new Date().getFullYear() + offset - 8).map((year) => <option key={year}>{year}</option>)}
        </select>
      </label>
    </div>}
  </div>;
}

export function JobsPage() {
  const { location, navigate, saveHistory } = usePlatform();
  const params = new URLSearchParams(location.search);
  if (params.get("location") === "Remote") params.set("work_mode", "remote");
  else if (params.get("location") === "India") params.set("country", "India");
  else if (params.get("location") && !params.has("city")) params.set("city", params.get("location"));
  params.delete("location");
  const query = params.get("q") || "";
  const [draft, setDraft] = useState(query);
  useEffect(() => setDraft(query), [query]);
  const [requestQuery, setRequestQuery] = useState(() => params.toString());
  const filterString = params.toString();
  useEffect(() => {
    const timer = setTimeout(() => setRequestQuery(filterString), 180);
    return () => clearTimeout(timer);
  }, [filterString]);
  const requestParams = new URLSearchParams(requestQuery);
  requestParams.delete("company_name");
  requestParams.set("limit", PAGE_SIZE);
  const { data, loading, error, reload } = useResource(`/api/global/jobs?${requestParams}`, undefined, 15_000);
  const page = Math.max(1, Number(params.get("page")) || 1);

  function update(values, replace = false) {
    const next = new URLSearchParams(params);
    if (!("page" in values)) next.delete("page");
    Object.entries(values).forEach(([key, value]) => value ? next.set(key, String(value)) : next.delete(key));
    navigate(`/jobs${next.size ? `?${next}` : ""}`, { preserveScroll: true, replace });
    return next;
  }

  function search(value) {
    const next = update({ q: value.trim() });
    setDraft(value);
    const filters = Object.fromEntries([...next.entries()].filter(([key]) => /^(type|company_id|country|city|category|work_mode|experience|posted|graduation_year)$/.test(key)));
    if (value.trim() || Object.keys(filters).length) saveHistory(value.trim(), filters);
  }

  return <section className="ir-page">
    <PageHeading title="Find jobs" description="Search published openings across the companies InternRadar monitors." />
    <form className="ir-job-search ir-panel" onSubmit={(event) => { event.preventDefault(); search(draft); }}>
      <div className="ir-field">
        <Search size={19} /><input aria-label="Search job titles, skills or companies" maxLength={160} placeholder="Job title, skill, or company" value={draft} onChange={(event) => setDraft(event.target.value)} />
        {draft && <button type="button" className="ir-icon-button" aria-label="Clear search" onClick={() => search("")}><X size={15} /></button>}
      </div>
      <button className="ir-button ir-button-primary">Search <ArrowRight size={15} /></button>
    </form>
    <div className="ir-quick-search" aria-label="Popular role searches">
      {PRESETS.map(([value, name]) => <button key={value} onClick={() => search(value)} className={query === value ? "ir-tag-selected" : ""}>{name}</button>)}
    </div>
    <SearchFilters params={params} update={update} />
    <div className="ir-results-heading">
      <div>
        <h2>{data && !error ? `${data.total.toLocaleString()} ${data.total === 1 ? "opening" : "openings"}` : "Verified openings"}</h2>
        {params.get("company_name") && <p>Company filter · {params.get("company_name")}</p>}
      </div>
      <label>Sort by
        <select value={params.get("sort") || "relevance"} onChange={(event) => update({ sort: event.target.value })}>
          {SORTS.map(([value, title]) => <option key={value} value={value}>{title}</option>)}
        </select>
      </label>
    </div>
    <ErrorBox error={error} retry={reload} />
    {loading || filterString !== requestQuery ? <Skeleton /> : !error && <>
      <JobList items={data?.items}>Try a different role or broaden your filters.{query && <> Searching for an employer? <Link to={`/companies?q=${encodeURIComponent(query)}`}>Look it up in Companies <ArrowRight size={13} /></Link></>}</JobList>
      <Pagination page={data?.page || page} pageSize={data?.pageSize || PAGE_SIZE} total={data?.total || 0} onPage={(value) => {
        update({ page: value === 1 ? "" : value });
        document.querySelector(".ir-results-heading")?.scrollIntoView({ block: "start" });
      }} />
    </>}
  </section>;
}

export function JobDetail({ id }) {
  const { account, session, isSaved, toggleSaved, toggleAccountItem, busy, navigate, localSaved } = usePlatform();
  const { data, error, loading, reload } = useResource(`/api/global/jobs/${encodeURIComponent(id)}`);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState("");
  const [report, setReport] = useState({ busy: false, error: "", message: "" });
  const job = data?.job || data || [...(account?.saved || []), ...(account?.applied || []), ...(localSaved || [])].find((item) => String(item.id) === String(id));
  const applied = account?.applied?.some((item) => String(item.id) === String(id));
  const saved = isSaved(id);
  const token = session?.access_token;

  async function reportJob(event) {
    event.preventDefault();
    setReport({ busy: true, error: "", message: "" });
    try {
      await api(`/api/global/jobs/${encodeURIComponent(id)}/report`, { method: "POST", token, body: { reason: reason.trim() } });
      setReporting(false);
      setReason("");
      setReport({ busy: false, error: "", message: "Report submitted." });
    } catch (error) {
      setReport({ busy: false, error: error.message, message: "" });
    }
  }

  return <section className="ir-page">
    <Link className="ir-back-link" to="/jobs"><ArrowLeft size={16} /> Find jobs</Link>
    {loading ? <Skeleton /> : !job ? <ErrorBox error={error || "This opening is unavailable."} retry={reload} /> : <>
      {error && error !== "This opening is unavailable." && <ErrorBox error={error} />}
      <div className="ir-detail-hero ir-panel">
        <Monogram text={companyNameFor(job)} />
        <div>
          {job.company_id ? <Link className="ir-overline-link" to={`/companies/${encodeURIComponent(job.company_id)}`}>{companyNameFor(job)}</Link> : <span className="ir-overline-link">{companyNameFor(job)}</span>}
          <h1>{job.title}</h1>
          <div className="ir-job-meta">{locationFor(job) && <span><MapPin size={15} />{locationFor(job)}</span>}{job.status && <Status value={job.status} />}</div>
        </div>
        <div className="ir-detail-actions">
          {canApply(job) && <ExternalLink className="ir-button ir-button-primary" href={job.application_url || job.applyUrl}>Apply on official site</ExternalLink>}
          <button className="ir-button" aria-pressed={saved} disabled={busy === `saved:${id}`} onClick={() => toggleSaved(job)}><Bookmark size={16} />{saved ? "Saved" : "Save job"}</button>
          <button className="ir-button" aria-pressed={Boolean(applied)} disabled={busy === `applied:${id}`} onClick={() => token
            ? toggleAccountItem("applied", id, applied) : navigate(`/login?next=${encodeURIComponent(`/jobs/${id}`)}`)}><Check size={16} />{applied ? "Applied" : "Mark as applied"}</button>
        </div>
      </div>
      <div className="ir-detail-grid">
        <article className="ir-panel ir-detail-body">
          <h2>Job description</h2>
          {job.description ? <div className="ir-job-description">{job.description}</div> : <p>The employer did not provide a description in this feed.</p>}
        </article>
        <div>
          <aside className="ir-panel ir-detail-facts">
            <h2>Posting details</h2>
            <dl>
              {[
                ["Location", locationFor(job)], ["Country", job.country], ["Employment", label(job.employment_type || job.job_type)], ["Work arrangement", label(job.work_mode)],
                ["Category", job.job_category && label(job.job_category)], ["Experience", job.experience_text || (job.experience_level && label(job.experience_level))],
                ["Graduation year", job.graduation_year], ["Posted", job.posted_at && dateTime(job.posted_at, { year: "numeric" })],
                ["Last verified", verifiedAtFor(job) && dateTime(verifiedAtFor(job), { year: "numeric", hour: "numeric", minute: "2-digit" })],
                ["Apply by", job.application_deadline && dateTime(job.application_deadline, { year: "numeric" })], ["Source", job.source_platform && label(job.source_platform)],
              ].map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value || "Not specified"}</dd></div>)}
            </dl>
          </aside>
          <div className="ir-report">
            <button className="ir-text-button" onClick={() => token ? setReporting(!reporting) : navigate(`/login?next=${encodeURIComponent(`/jobs/${id}`)}`)}><Flag size={14} /> Report expired listing</button>
            {reporting && <form onSubmit={reportJob} className="ir-form-stack">
              <label>Reason <textarea maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="The listing is no longer available…" required /></label>
              <button className="ir-button" disabled={report.busy}>Submit report</button>
            </form>}
            <ErrorBox error={report.error} />
            {report.message && <p className="ir-success-message" role="status">{report.message}</p>}
          </div>
        </div>
      </div>
    </>}
  </section>;
}
