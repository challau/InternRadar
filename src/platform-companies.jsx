import React, { useEffect, useRef, useState } from "react";
import { Activity, ArrowLeft, ArrowRight, Building2, Globe2, Plus, Radio, RefreshCw, Search, Star } from "lucide-react";
import {
  api, dateTime, Empty, ErrorBox, ExternalLink, label, Link, LoadingIcon, Monogram, PageHeading,
  Pagination, relativeTime, Skeleton, Status, usePlatform, useResource,
} from "./platform-ui.jsx";
import { JobList } from "./platform-jobs.jsx";

const PAGE_SIZE = 20;
const PROVIDERS = [["greenhouse", "Greenhouse"], ["lever", "Lever"], ["ashby", "Ashby"], ["smartrecruiters", "SmartRecruiters"], ["recruitee", "Recruitee"], ["workable", "Workable"], ["custom", "Approved custom feed"]];
const DISCOVERY_ACTIVE = new Set(["queued", "running"]);

export function AdminToken() {
  const { adminToken, setAdminToken } = usePlatform();
  const [draft, setDraft] = useState(adminToken);
  const [message, setMessage] = useState("");
  useEffect(() => setDraft(adminToken), [adminToken]);
  return <form className="ir-admin-token" onSubmit={(event) => {
    event.preventDefault();
    setAdminToken(draft.trim());
    setMessage(draft.trim() ? "Admin token set for this tab." : "Admin token cleared.");
  }}>
    <label>Admin token<input type="password" autoComplete="off" value={draft} onChange={(event) => setDraft(event.target.value)} /></label>
    <button className="ir-button">{draft ? "Set token" : "Clear token"}</button>
    {message && <small role="status">{message}</small>}
  </form>;
}

function DiscoveryStatus({ id, initial }) {
  const { data, error, loading, reload } = useResource(id ? `/api/global/companies/discovery/${encodeURIComponent(id)}` : null, undefined, 3000);
  const discovery = data || initial;
  if (!id && !initial) return null;
  return <aside className="ir-panel ir-discovery" aria-live="polite">
    <Radio size={19} />
    <div>
      <h2>Company discovery</h2>
      <ErrorBox error={error} retry={reload} />
      {discovery ? <>
        <Status value={discovery.status} />
        <p>{discovery.message || (DISCOVERY_ACTIVE.has(discovery.status) ? "The worker will check the company’s official career sites." : "Discovery has finished.")}</p>
        <div className="ir-inline-links">
          {discovery.website && <ExternalLink href={discovery.website}>Official site</ExternalLink>}
          {discovery.careers_url && <ExternalLink href={discovery.careers_url}>Careers page</ExternalLink>}
          {discovery.detected_provider && <span>{label(discovery.detected_provider)}</span>}
          {discovery.company_id && <Link to={`/companies/${encodeURIComponent(discovery.company_id)}`}>Company profile <ArrowRight size={14} /></Link>}
        </div>
      </> : loading && <p>Checking discovery status…</p>}
    </div>
  </aside>;
}

function CompanyRegister({ onCreated }) {
  const { adminToken } = usePlatform();
  const [provider, setProvider] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function register(event) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    if (form.pollIntervalMinutes) form.pollIntervalMinutes = Number(form.pollIntervalMinutes);
    setBusy(true); setError("");
    try {
      const data = await api("/api/global/companies", { method: "POST", token: adminToken, body: form });
      onCreated(data.company?.id || data.id);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }
  return <div className="ir-panel ir-register-company">
    <h2>Register an official career site</h2>
    <p>Choose a supported connector when you know the ATS board. The worker verifies sources before publishing jobs.</p>
    <AdminToken />
    <ErrorBox error={error} />
    <form onSubmit={register} className="ir-form-grid">
      <label>Company name<input name="name" required maxLength={120} placeholder="Company name" /></label>
      <label>Country<input name="country" maxLength={80} placeholder="Country" /></label>
      <label>Official website<input name="website" required type="url" placeholder="https://company.com" /></label>
      <label>Official careers page<input name="careerUrl" required type="url" placeholder="https://company.com/careers" /></label>
      <label>Connector<select name="provider" value={provider} onChange={(event) => setProvider(event.target.value)}>
        <option value="">Detect from careers page</option>{PROVIDERS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      {provider && provider !== "custom" && <label>ATS board ID<input name="boardId" maxLength={200} placeholder="Company identifier" /></label>}
      {provider === "custom" && <label>Approved JSON feed URL<input name="feedUrl" required type="url" placeholder="https://company.com/jobs.json" /></label>}
      <label>Polling interval<select name="pollIntervalMinutes" defaultValue="">
        <option value="">Provider default</option>{[[60, "Hourly"], [180, "Every 3 hours"], [360, "Every 6 hours"], [720, "Every 12 hours"], [1440, "Daily"]].map(([value, title]) => <option key={value} value={value}>{title}</option>)}
      </select></label>
      <div className="ir-form-submit"><button className="ir-button ir-button-primary" disabled={busy}>{busy ? <LoadingIcon /> : <Plus size={15} />} Register company</button></div>
    </form>
  </div>;
}

export function CompaniesPage({ LegacyManage, SourceManage }) {
  const { location, navigate, adminToken, setAdminToken } = usePlatform();
  const params = new URLSearchParams(location.search);
  const view = params.get("view") || "directory";
  const query = params.get("q") || "";
  const country = params.get("country") || "";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const jobId = params.get("discovery");
  const [draft, setDraft] = useState(query);
  const [countryDraft, setCountryDraft] = useState(country);
  const [startDiscoveryFor, setStartDiscoveryFor] = useState("");
  const [discovering, setDiscovering] = useState(false);
  const [discovery, setDiscovery] = useState(null);
  const [discoveryError, setDiscoveryError] = useState("");
  const attempted = useRef("");
  useEffect(() => { setDraft(query); setCountryDraft(country); }, [query, country]);
  const { data, error, loading, reload } = useResource(view === "directory" ?
    `/api/global/companies?${new URLSearchParams({ q: query, country, page, limit: PAGE_SIZE })}` : null);

  async function discover(name) {
    if (discovering || name.trim().length < 2) return;
    setDiscovering(true); setDiscoveryError("");
    try {
      const result = await api("/api/global/companies/discover", { method: "POST", body: { name } });
      setDiscovery(result);
      const next = new URLSearchParams(window.location.search);
      next.set("discovery", result.id);
      navigate(`/companies?${next}`, { preserveScroll: true, replace: true });
    } catch (cause) {
      setDiscoveryError(cause.message);
    } finally {
      setDiscovering(false);
    }
  }

  useEffect(() => {
    if (startDiscoveryFor !== query || !query || country || loading || error || !data || attempted.current === query) return;
    attempted.current = query;
    setStartDiscoveryFor("");
    if (!data.total) discover(query);
  }, [startDiscoveryFor, query, country, loading, error, data]);

  function search(event) {
    event.preventDefault();
    const name = draft.trim();
    const region = countryDraft.trim();
    const next = new URLSearchParams();
    if (name) next.set("q", name);
    if (region) next.set("country", region);
    setStartDiscoveryFor(name);
    attempted.current = "";
    setDiscovery(null);
    setDiscoveryError("");
    navigate(`/companies${next.size ? `?${next}` : ""}`, { preserveScroll: true });
  }

  return <section className="ir-page">
    <PageHeading title="Companies" description="Find employers, check source coverage, and discover official career pages.">
      <Link to={view === "add" ? "/companies" : "/companies?view=add"} className="ir-button ir-button-primary"><Plus size={16} /> Register company</Link>
    </PageHeading>
    <nav className="ir-tabs" aria-label="Company views">
      <Link to="/companies" aria-current={view === "directory" ? "page" : undefined}>Directory</Link>
      <Link to="/companies?view=sources" aria-current={view === "sources" ? "page" : undefined}>Manage feeds</Link>
      <Link to="/companies?view=targets" aria-current={view === "targets" ? "page" : undefined}>Legacy targets</Link>
    </nav>
    {view === "add" && <CompanyRegister onCreated={(id) => navigate(id ? `/companies/${encodeURIComponent(id)}` : "/companies")} />}
    {view === "sources" && <div className="ir-legacy"><SourceManage token={adminToken} setToken={setAdminToken} /></div>}
    {view === "targets" && <div className="ir-legacy"><LegacyManage token={adminToken} setToken={setAdminToken} /></div>}
    {view === "directory" && <>
      <form className="ir-directory-search ir-panel" onSubmit={search}>
        <div className="ir-field"><Search size={17} /><input aria-label="Company name" value={draft} maxLength={120} placeholder="Search by company name" onChange={(event) => setDraft(event.target.value)} /></div>
        <div className="ir-field"><Globe2 size={16} /><input aria-label="Filter by company country" value={countryDraft} maxLength={80} placeholder="Any country" onChange={(event) => setCountryDraft(event.target.value)} /></div>
        <button className="ir-button ir-button-primary">Search companies <ArrowRight size={15} /></button>
      </form>
      <ErrorBox error={discoveryError} />
      <DiscoveryStatus id={jobId} initial={discovery} />
      <div className="ir-results-heading"><div><h2>{data ? `${data.total.toLocaleString()} ${data.total === 1 ? "company" : "companies"}` : "Company directory"}</h2></div>
        {query.length >= 2 && !jobId && <button className="ir-button" disabled={discovering} onClick={() => discover(query)}>{discovering ? <LoadingIcon /> : <Radio size={15} />} Discover “{query}”</button>}
      </div>
      <ErrorBox error={error} retry={reload} />
      {loading ? <Skeleton count={6} /> : !error && (data?.items?.length ? <>
        <div className="ir-panel ir-table-scroll">
          <table className="ir-table"><thead><tr><th>Company</th><th>Country</th><th>Coverage</th><th><span className="ir-sr-only">Profile</span></th></tr></thead>
            <tbody>{data.items.map((company) => {
              const to = `/companies/${encodeURIComponent(company.id)}`;
              return <tr key={company.id}>
                <td><Link to={to} className="ir-company-name"><Monogram text={company.name} /><strong>{company.name}</strong></Link></td>
                <td>{company.country || "Not specified"}</td>
                <td><Status value={company.status} /></td>
                <td><Link className="ir-icon-button" to={to} aria-label={`View ${company.name}`}><ArrowRight size={17} /></Link></td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <Pagination page={data.page || page} pageSize={data.pageSize || PAGE_SIZE} total={data.total} onPage={(value) => {
          const next = new URLSearchParams(params);
          if (value > 1) next.set("page", value); else next.delete("page");
          navigate(`/companies?${next}`, { preserveScroll: true });
        }} />
      </> : <Empty title="No matching companies" icon={Building2}>Try another name, clear the country filter, or request discovery.</Empty>)}
    </>}
  </section>;
}

export function CompanyProfile({ id }) {
  const { account, session, adminToken, location, navigate, toggleAccountItem, busy } = usePlatform();
  const [operation, setOperation] = useState({ busy: "", error: "", message: "" });
  const [showAdmin, setShowAdmin] = useState(false);
  const [discovery, setDiscovery] = useState(null);
  const params = new URLSearchParams(location.search);
  const page = Math.max(1, Number(params.get("page")) || 1);
  const endpoint = `/api/global/companies/${encodeURIComponent(id)}`;
  const profile = useResource(endpoint, undefined, 20_000);
  const jobs = useResource(`${endpoint}/jobs?page=${page}&limit=12`, undefined, 20_000);
  const logs = useResource(showAdmin && adminToken ? `${endpoint}/logs` : null, adminToken, 20_000);
  const company = profile.data?.company || profile.data;
  const favorite = account?.favorites?.some((item) => String(item.id) === String(id));
  const monitoring = company?.sources?.some((source) => source.monitoring_enabled);

  async function action(kind) {
    setOperation({ busy: kind, error: "", message: "" });
    try {
      if (kind === "discover") {
        const data = await api("/api/global/companies/discover", { method: "POST", body: { name: company.name, companyId: company.id } });
        setDiscovery(data);
        setOperation({ busy: "", error: "", message: "" });
      } else {
        await api(`${endpoint}/${kind}`, {
          method: kind === "sync" ? "POST" : "PATCH", token: adminToken,
          body: kind === "monitoring" ? { enabled: !monitoring } : undefined,
        });
        setOperation({ busy: "", error: "", message: kind === "sync" ? "Synchronization queued." : "Monitoring settings saved." });
        profile.reload();
        logs.reload();
      }
    } catch (error) {
      setOperation({ busy: "", error: error.message, message: "" });
    }
  }

  return <section className="ir-page">
    <Link className="ir-back-link" to="/companies"><ArrowLeft size={16} /> Companies</Link>
    <ErrorBox error={profile.error} retry={profile.reload} />
    {profile.loading ? <Skeleton /> : company && <>
      <div className="ir-detail-hero ir-panel">
        <Monogram text={company.name} />
        <div>
          <h1>{company.name}</h1>
          <div className="ir-job-meta"><Status value={company.status} />{company.country && <span><Globe2 size={14} /> {company.country}</span>}</div>
          <div className="ir-inline-links">
            <ExternalLink href={company.website}>Official site</ExternalLink>
            <ExternalLink href={company.careers_url}>Careers page</ExternalLink>
          </div>
        </div>
        <div className="ir-detail-actions">
          <button className="ir-button" aria-pressed={Boolean(favorite)} disabled={busy === `favorites:${id}`} onClick={() => session ? toggleAccountItem("favorites", id, favorite) : navigate(`/login?next=${encodeURIComponent(location.pathname)}`)}>
            <Star size={16} />{favorite ? "Following" : "Follow company"}
          </button>
          <button className="ir-button" onClick={() => setShowAdmin(!showAdmin)} aria-expanded={showAdmin}><Activity size={15} /> Manage</button>
        </div>
      </div>
      <div className="ir-company-metrics">
        {[
          ["Active openings", company.counts?.total],
          ["Internships", company.counts?.internships],
          ["Full-time jobs", company.counts?.fullTime],
          ["Last successful sync", relativeTime(company.lastSynchronized)],
        ].map(([name, value]) => <div className="ir-panel" key={name}><span>{name}</span><strong>{typeof value === "number" ? value.toLocaleString() : value ?? "—"}</strong></div>)}
      </div>
      <ErrorBox error={operation.error} />
      {operation.message && <p className="ir-success-message" role="status">{operation.message}</p>}
      <DiscoveryStatus id={discovery?.id} initial={discovery} />
      <div className="ir-panel ir-company-sources">
        <div className="ir-section-header">
          <div><h2>Career sources</h2><p>Application links come from verified career feeds.</p></div>
          {!company.sources?.some((source) => source.is_verified) && <button className="ir-button" onClick={() => action("discover")} disabled={Boolean(operation.busy)}>
            {operation.busy === "discover" ? <LoadingIcon /> : <Radio size={15} />} Discover careers
          </button>}
        </div>
        {company.sources?.length ? <div className="ir-source-list">{company.sources.map((source) => <article key={source.id}>
          <div><strong><ExternalLink href={source.career_url}>{label(source.provider)}</ExternalLink></strong><small>Last verified {relativeTime(source.last_successful_at).toLowerCase()} · Next check {dateTime(source.next_sync_at, { hour: "numeric", minute: "2-digit" })}</small>{showAdmin && source.last_error && <p className="ir-source-error">{source.last_error}</p>}</div>
          <Status value={source.connection_status} />
        </article>)}</div> : <p className="ir-muted">No career feeds configured.</p>}
      </div>
      {showAdmin && <section className="ir-panel ir-company-sources">
        <div className="ir-section-header"><div><h2>Company monitoring</h2><p>Queue a source check or change the schedule.</p></div></div>
        <AdminToken />
        <div className="ir-page-actions">
          <button className="ir-button" disabled={Boolean(operation.busy) || !company.sources?.length} onClick={() => action("sync")}>{operation.busy === "sync" ? <LoadingIcon /> : <RefreshCw size={15} />} Sync now</button>
          <button className="ir-button" disabled={Boolean(operation.busy) || !company.sources?.length} onClick={() => action("monitoring")}>{monitoring ? "Pause monitoring" : "Enable monitoring"}</button>
          <Link className="ir-button" to="/companies?view=sources">Configure connector <ArrowRight size={14} /></Link>
        </div>
        {logs.loading ? <Skeleton count={2} /> : logs.error ? <ErrorBox error={logs.error} retry={logs.reload} /> : adminToken && <div><h3>Synchronization history</h3><ActivityList items={logs.data?.items} /></div>}
      </section>}
      <div className="ir-results-heading"><div><h2>Open positions</h2><p>Jobs from verified sources for {company.name}.</p></div>
        <Link className="ir-button" to={`/jobs?${new URLSearchParams({ company_id: id, company_name: company.name })}`}>Filter openings <ArrowRight size={15} /></Link>
      </div>
      <ErrorBox error={jobs.error} retry={jobs.reload} />
      {jobs.loading ? <Skeleton /> : !jobs.error && <>
        <JobList items={jobs.data?.items}>Check the careers page or return after the next sync.</JobList>
        <Pagination page={jobs.data?.page || page} pageSize={jobs.data?.pageSize || 12} total={jobs.data?.total || 0} onPage={(value) => navigate(`${location.pathname}?page=${value}`, { preserveScroll: true })} />
      </>}
    </>}
  </section>;
}

export function ActivityList({ items = [] }) {
  return items.length ? <ul className="ir-activity-list">{items.map((item) => <li key={item.id}>
    <Status value={item.event_type} /><div><strong>{item.message}</strong><small>{dateTime(item.created_at, { hour: "numeric", minute: "2-digit" })}</small></div>
  </li>)}</ul> : <p className="ir-muted">No synchronization activity recorded.</p>;
}
