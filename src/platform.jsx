import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity, ArrowRight, ArrowUpRight, Bell, Bookmark, BriefcaseBusiness, Building2, CircleAlert,
  Clock3, Compass, GraduationCap, LayoutDashboard, Menu, Moon, Plus, Radio, Radar, Search,
  Settings, Sun, X,
} from "lucide-react";
import { supabase } from "./supabase.js";
import {
  api, dateTime, Empty, ErrorBox, label, Link, LoadingIcon, Monogram, PageHeading, PlatformContext,
  relativeTime, Skeleton, Status, usePlatform, useResource,
} from "./platform-ui.jsx";
import { JobDetail, JobsPage } from "./platform-jobs.jsx";
import { ActivityList, AdminToken, CompaniesPage, CompanyProfile } from "./platform-companies.jsx";
import { AccountJobs, AuthPage, SettingsPage } from "./platform-account.jsx";
import { PublicSearch } from "./public-search.jsx";
import "./platform.css";

const NAVIGATION = [
  ["Overview", [
    ["/dashboard", "Dashboard", LayoutDashboard],
    ["/jobs", "Find jobs", Search],
    ["/companies", "Companies", Building2],
    ["/monitoring", "Monitoring", Radio],
  ]],
  ["Workspace", [
    ["/saved", "Saved jobs", Bookmark],
    ["/applied", "Applied jobs", BriefcaseBusiness],
    ["/settings?view=alerts", "Job alerts", Bell],
    ["/settings", "Settings", Settings],
  ]],
];
const THEMES = new Set(["system", "dark", "light"]);

function browserLocation() {
  return { pathname: window.location.pathname, search: window.location.search };
}

function stored(key, fallback, storage = localStorage) {
  try { return storage.getItem(key) ?? fallback; } catch { return fallback; }
}

function persist(key, value, storage = localStorage) {
  try { storage.setItem(key, value); } catch {}
}

function Brand() {
  return <Link className="ir-brand" to="/">
    <span className="ir-brand-mark"><Radar size={21} /></span><strong>InternRadar</strong>
  </Link>;
}

function Sidebar({ open, close }) {
  const { location, account, localSaved, session } = usePlatform();
  const saved = new Set([...(account?.saved || []), ...localSaved].map((job) => String(job.id))).size;
  const alerts = account?.notifications?.filter((item) => !item.read_at).length || 0;
  const alertRoute = location.pathname === "/settings" && new URLSearchParams(location.search).get("view") === "alerts";
  return <>
    {open && <button className="ir-scrim" onClick={close} aria-label="Close navigation" tabIndex={-1} />}
    <aside className={`ir-sidebar ${open ? "ir-sidebar-open" : ""}`} id="platform-navigation">
      <div className="ir-side-brand"><Brand /><button type="button" className="ir-icon-button ir-close-sidebar" onClick={close} aria-label="Close navigation"><X size={19} /></button></div>
      <nav aria-label="Main navigation" className="ir-navigation">
        {NAVIGATION.map(([title, links]) => <div className="ir-nav-group" key={title}>
          <span>{title}</span>
          {links.map(([path, name, Icon]) => {
            const active = path.includes("?") ? alertRoute : location.pathname.startsWith(path) && !(path === "/settings" && alertRoute);
            const count = path === "/saved" ? saved : path.includes("?view=alerts") ? alerts : 0;
            return <Link to={path} key={path} aria-current={active ? "page" : undefined}>
              <Icon size={17} strokeWidth={1.8} /><span>{name}</span>{count > 0 && <small>{count.toLocaleString()}</small>}
            </Link>;
          })}
        </div>)}
      </nav>
      <div className="ir-sidebar-foot">
        <Link className="ir-sidebar-account" to={session ? "/settings" : "/login"}>
          <Monogram text={session?.user?.email ? session.user.email.split("@")[0] : "Guest"} />
          <div><strong>{session ? "Your account" : "Guest workspace"}</strong><small>{session?.user?.email || "Sign in to sync your activity"}</small></div>
          <ArrowUpRight size={14} />
        </Link>
      </div>
    </aside>
  </>;
}

function Header({ menuOpen, toggleMenu, dark }) {
  const { location, session, navigate, applyTheme, saveHistory } = usePlatform();
  const query = location.pathname === "/jobs" ? new URLSearchParams(location.search).get("q") || "" : "";
  const [term, setTerm] = useState(query);
  const input = useRef(null);
  useEffect(() => setTerm(query), [query]);
  useEffect(() => {
    function shortcut(event) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault(); input.current?.focus();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  return <header className="ir-header">
    <button className="ir-icon-button ir-menu-button" aria-controls="platform-navigation" aria-expanded={menuOpen} onClick={toggleMenu} aria-label="Open navigation"><Menu size={22} /></button>
    <div className="ir-mobile-brand"><Brand /></div>
    <form className="ir-header-search" onSubmit={(event) => {
      event.preventDefault();
      const value = term.trim();
      navigate(value ? `/jobs?q=${encodeURIComponent(value)}` : "/jobs");
      if (value) saveHistory(value, {});
    }} role="search">
      <button aria-label="Search jobs"><Search size={17} /></button>
      <input ref={input} maxLength={120} aria-label="Global job search" placeholder="Search jobs and employers…" value={term} onChange={(event) => setTerm(event.target.value)} />
      <kbd title="Control or Command + K">⌘ K</kbd>
    </form>
    <div className="ir-header-actions">
      <button className="ir-icon-button" title={dark ? "Use light theme" : "Use dark theme"} aria-label={dark ? "Use light theme" : "Use dark theme"} onClick={() => applyTheme(dark ? "light" : "dark", true)}>
        {dark ? <Sun size={18} /> : <Moon size={17} />}
      </button>
      <Link to={session ? "/settings?view=alerts" : "/login"} className="ir-button ir-header-account">{session ? <><Bell size={16} /> Alerts</> : "Sign in"}</Link>
    </div>
  </header>;
}

function Landing() {
  return <section className="ir-page ir-landing">
    <div className="ir-landing-hero">
      <div className="ir-landing-content">
        <h1>Find your next role, anywhere.</h1>
        <p>Search internships and jobs from verified company career feeds. Find relevant openings and apply directly with the employer.</p>
        <div className="ir-page-actions">
          <Link className="ir-button ir-button-primary" to="/jobs">Explore jobs <ArrowRight size={17} /></Link>
          <Link className="ir-button ir-hero-secondary" to="/dashboard">View dashboard</Link>
        </div>
      </div>
      <div className="ir-radar-graphic" aria-hidden="true"><span /><span /><span /><span /><i /><i /><i /><b /></div>
    </div>
    <div className="ir-landing-cards">
      {[
        [Search, "Search across roles", "Filter openings by company, country, employment type, and work arrangement.", "/jobs"],
        [Building2, "Explore companies", "Find an employer and see its careers page, verified sources, and open positions.", "/companies"],
        [Bell, "Track opportunities", "Save openings, track applications, and get alerts for matching jobs.", "/settings?view=alerts"],
      ].map(([Icon, title, description, path]) => <Link className="ir-panel ir-landing-card" to={path} key={path}>
        <span className="ir-metric-icon"><Icon size={19} /></span><ArrowUpRight size={17} />
        <h2>{title}</h2><p>{description}</p>
      </Link>)}
    </div>
  </section>;
}

const METRICS = [
  ["active_jobs", "Active jobs", BriefcaseBusiness, "/jobs"],
  ["companies_monitored", "Companies monitored", Building2, "/monitoring"],
  ["internships", "Internships", GraduationCap, "/jobs?type=internship"],
  ["full_time", "Full-time jobs", Compass, "/jobs?type=full_time"],
  ["new_today", "Discovered today", Plus, null],
  ["recently_updated", "Recently updated", Clock3, null],
  ["expired", "Expired or closed", Bookmark, null],
  ["failed_syncs", "Failed syncs", CircleAlert, "/monitoring"],
];

function Metrics({ data }) {
  return <div className="ir-metrics">{METRICS.map(([key, name, Icon, path]) => {
    const contents = <>
      <div><span className={`ir-metric-icon ${key === "failed_syncs" ? "ir-metric-warning" : ""}`}><Icon size={17} /></span>{path && <ArrowUpRight size={15} />}</div>
      <strong>{data?.[key] === undefined ? "—" : Number(data[key]).toLocaleString()}</strong>
      <span>{name}</span>
    </>;
    return path ? <Link key={key} className="ir-metric ir-panel" to={path}>{contents}</Link> : <article key={key} className="ir-metric ir-panel">{contents}</article>;
  })}</div>;
}

function DashboardPanel({ title, description, action, children }) {
  return <section className="ir-panel ir-dashboard-panel">
    <div className="ir-section-header"><div><h2>{title}</h2>{description && <p>{description}</p>}</div>{action}</div>
    {children}
  </section>;
}

function Distribution({ items = [], missing = "No data to display." }) {
  const max = Math.max(1, ...items.map((item) => Number(item.count)));
  return items.length ? <ul className="ir-distribution">{items.map((item) => <li key={item.label}>
    <div><span>{label(item.label)}</span><strong>{Number(item.count).toLocaleString()}</strong></div>
    <span className="ir-bar"><i style={{ width: `${Number(item.count) / max * 100}%` }} /></span>
  </li>)}</ul> : <p className="ir-muted">{missing}</p>;
}

function Dashboard() {
  const dashboard = useResource("/api/global/dashboard", undefined, 30_000);
  const live = useResource("/api/global/monitoring", undefined, 30_000);
  const data = dashboard.data;
  const monitoring = live.data;
  return <section className="ir-page">
    <PageHeading title="Dashboard" description="Live coverage, openings, and source health across InternRadar.">
      <Link to="/jobs" className="ir-button ir-button-primary">Find jobs <ArrowRight size={15} /></Link>
    </PageHeading>
    <ErrorBox error={dashboard.error} retry={dashboard.reload} />
    {dashboard.loading && !data ? <Skeleton count={4} /> : data && <>
      <Metrics data={data} />
      <div className="ir-dashboard-grid ir-dashboard-main">
        <DashboardPanel title="Recently discovered jobs" description="New openings from verified career sources." action={<Link to="/jobs?sort=verified" className="ir-text-button">View all <ArrowRight size={14} /></Link>}>
          {data.recent_jobs?.length ? <ul className="ir-dashboard-list">{data.recent_jobs.slice(0, 6).map((job) => <li key={job.id}>
            <Monogram text={job.company_name} /><div><Link to={`/jobs/${encodeURIComponent(job.id)}`}>{job.title}</Link><small>{[job.company_name, job.location_text || job.country].filter(Boolean).join(" · ")}</small></div>
            <span>{relativeTime(job.first_discovered_at || job.created_at)}</span>
          </li>)}</ul> : <Empty title="No verified jobs discovered" icon={BriefcaseBusiness}>Openings appear after a configured feed synchronizes successfully.</Empty>}
        </DashboardPanel>
        <DashboardPanel title="Jobs by country" description="Verified active openings by location.">
          <Distribution items={data.by_country?.slice(0, 6)} />
        </DashboardPanel>
      </div>
      <div className="ir-dashboard-grid">
        <DashboardPanel title="Recently monitored companies" action={<Link to="/companies" className="ir-text-button">Directory <ArrowRight size={14} /></Link>}>
          {data.recent_companies?.length ? <ul className="ir-dashboard-list">{data.recent_companies.slice(0, 5).map((company) => <li key={company.id}>
            <Monogram text={company.name} /><div><Link to={`/companies/${encodeURIComponent(company.id)}`}>{company.name}</Link><small>Last successful sync</small></div><span>{relativeTime(company.last_successful_at)}</span>
          </li>)}</ul> : <p className="ir-muted">No successful company synchronizations recorded.</p>}
        </DashboardPanel>
        <DashboardPanel title="Jobs by employment type"><Distribution items={data.by_employment?.slice(0, 8)} /></DashboardPanel>
      </div>
    </>}
    <div className="ir-dashboard-grid">
      <DashboardPanel title="Monitoring activity" action={<Link to="/monitoring" className="ir-text-button">Monitoring <ArrowRight size={14} /></Link>}>
        <ErrorBox error={live.error} retry={live.reload} />
        {live.loading ? <Skeleton count={2} /> : monitoring && <ActivityList items={monitoring.logs?.slice(0, 4)} />}
      </DashboardPanel>
      {data && <DashboardPanel title="Source integration status"><Distribution items={data.source_status} /></DashboardPanel>}
    </div>
  </section>;
}

function Monitoring() {
  const { adminToken } = usePlatform();
  const { data, error, loading, reload } = useResource("/api/global/monitoring", undefined, 15_000);
  const [manage, setManage] = useState(false);
  const [operation, setOperation] = useState({ busy: false, error: "", message: "" });
  async function toggle() {
    setOperation({ busy: true, error: "", message: "" });
    try {
      await api(`/api/global/monitoring/${data.enabled ? "stop" : "start"}`, { method: "POST", token: adminToken });
      setOperation({ busy: false, error: "", message: data.enabled ? "Scheduled monitoring paused." : "Scheduled monitoring enabled." });
      reload();
    } catch (cause) {
      setOperation({ busy: false, error: cause.message, message: "" });
    }
  }
  return <section className="ir-page">
    <PageHeading title="Monitoring" description="Check synchronization schedules, source health, and recent activity.">
      <button className="ir-button" onClick={reload} disabled={loading}><Activity size={16} /> Refresh</button>
      <button className="ir-button" onClick={() => setManage(!manage)} aria-expanded={manage}><Settings size={16} /> Manage schedule</button>
    </PageHeading>
    <ErrorBox error={error} retry={reload} />
    {manage && <DashboardPanel title="Scheduled synchronization" description="Controls the background schedule for registered sources.">
      <AdminToken />
      <ErrorBox error={operation.error} />
      {operation.message && <p className="ir-success-message" role="status">{operation.message}</p>}
      {data && typeof data.enabled === "boolean" && <button className="ir-button ir-button-primary" onClick={toggle} disabled={operation.busy}>{operation.busy && <LoadingIcon />}{data.enabled ? "Pause scheduled monitoring" : "Start scheduled monitoring"}</button>}
    </DashboardPanel>}
    {loading && !data ? <Skeleton /> : data && <>
      <div className="ir-monitor-state ir-panel"><span className="ir-metric-icon"><Radio size={20} /></span><div><h2>Scheduled monitoring</h2><p>Source checks are handled by the background worker.</p></div><Status value={data.enabled ? "enabled" : "paused"} /></div>
      <DashboardPanel title="Career sources" action={<Link className="ir-text-button" to="/companies?view=sources">Manage feeds <ArrowRight size={14} /></Link>}>
        {data.sources?.length ? <div className="ir-table-scroll"><table className="ir-table ir-monitor-table"><thead>
          <tr><th>Company or board</th><th>Provider</th><th>Status</th><th>Last successful sync</th><th>Next check</th></tr>
        </thead><tbody>{data.sources.map((source) => <tr key={source.id}>
          <td>{source.company_id ? <Link className="ir-emphasis" to={`/companies/${encodeURIComponent(source.company_id)}`}>{source.company_name || source.board_id || "Company profile"}</Link> : source.company_name || source.board_id || "Career source"}</td>
          <td>{label(source.provider)}</td><td><Status value={source.monitoring_enabled ? source.connection_status : "paused"} /></td>
          <td>{relativeTime(source.last_successful_at)}</td><td>{source.monitoring_enabled ? dateTime(source.next_sync_at, { hour: "numeric", minute: "2-digit" }) : "Paused"}</td>
        </tr>)}</tbody></table></div> : <Empty title="No career feeds configured" icon={Radio}>Register a verified source to start collecting openings.</Empty>}
      </DashboardPanel>
      <DashboardPanel title="Synchronization logs" description="Recent activity across configured feeds."><ActivityList items={data.logs} /></DashboardPanel>
    </>}
  </section>;
}

function ActivePage({ LegacyManage, SourceManage }) {
  const { location } = usePlatform();
  const path = location.pathname.replace(/\/$/, "") || "/";
  switch (path) {
    case "/": return location.search.includes("q=") ? <JobsPage /> : <Landing />;
    case "/dashboard": return <Dashboard />;
    case "/jobs": return <JobsPage />;
    case "/companies": return <CompaniesPage LegacyManage={LegacyManage} SourceManage={SourceManage} />;
    case "/monitoring": return <Monitoring />;
    case "/login": return <AuthPage />;
    case "/saved": return <AccountJobs kind="saved" />;
    case "/applied": return <AccountJobs kind="applied" />;
    case "/settings": return <SettingsPage />;
    default: {
      const match = path.match(/^\/(jobs|companies)\/([^/]+)$/);
      if (match) {
        try {
          const id = decodeURIComponent(match[2]);
          return match[1] === "jobs" ? <JobDetail key={id} id={id} /> : <CompanyProfile key={id} id={id} />;
        } catch {}
      }
      return <section className="ir-page"><Empty title="Page unavailable" action={<Link className="ir-button" to="/">Back to InternRadar <ArrowRight size={15} /></Link>}>Check the address or choose a page from the menu.</Empty></section>;
    }
  }
}

export function GlobalPlatform({ LegacyManage, SourceManage, initialSaved }) {
  const [location, setLocation] = useState(browserLocation);
  const [menuOpen, setMenuOpen] = useState(false);
  const [theme, setTheme] = useState(() => {
    const storedTheme = stored("internradar:theme", "system");
    return THEMES.has(storedTheme) ? storedTheme : "system";
  });
  const [systemDark, setSystemDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const [adminToken, setAdminTokenState] = useState(() => stored("internradar:admin-token", "", sessionStorage));
  const [localSaved, setLocalSaved] = useState(initialSaved);
  const [authLoading, setAuthLoading] = useState(Boolean(supabase));
  const [session, setSession] = useState(null);
  const [busy, setBusy] = useState("");
  const activeMutations = useRef(new Set());
  const [actionError, setActionError] = useState("");
  const token = session?.access_token;
  const accountResource = useResource(token ? "/api/global/account" : null, token, 35_000);
  const account = accountResource.data;
  const dark = theme === "dark" || (theme === "system" && systemDark);
  const loadedPreference = account?.preferences?.theme;
  const path = location.pathname.replace(/\/$/, "") || "/";
  const view = new URLSearchParams(location.search).get("view");
  const companyId = path.match(/^\/companies\/([^/]+)$/)?.[1];
  const publicPage = path === "/" || (path === "/jobs" && view !== "advanced") ||
    (path === "/companies" && !view) || (Boolean(companyId) && view !== "profile");
  const darkPage = dark && !publicPage;

  const navigate = useCallback((path, { replace = false, preserveScroll = false } = {}) => {
    const next = new URL(path, window.location.origin);
    if (next.origin !== window.location.origin) return;
    if (next.pathname !== window.location.pathname || next.search !== window.location.search || next.hash !== window.location.hash) {
      window.history[replace ? "replaceState" : "pushState"]({}, "", next);
      setLocation(browserLocation());
      if (!preserveScroll) {
        setMenuOpen(false);
        setActionError("");
        window.scrollTo(0, 0);
        requestAnimationFrame(() => document.getElementById("app-main")?.focus({ preventScroll: true }));
      }
    } else if (!preserveScroll) {
      setMenuOpen(false);
      window.scrollTo(0, 0);
    }
  }, []);

  const setAdminToken = useCallback((value) => {
    setAdminTokenState(value);
    persist("internradar:admin-token", value, sessionStorage);
  }, []);

  useEffect(() => {
    function back() { setLocation(browserLocation()); setMenuOpen(false); setActionError(""); }
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const changed = (event) => setSystemDark(event.matches);
    media.addEventListener("change", changed);
    return () => media.removeEventListener("change", changed);
  }, []);
  useEffect(() => {
    document.documentElement.style.colorScheme = darkPage ? "dark" : "light";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", darkPage ? "#11171a" : "#f7f9f8");
  }, [darkPage]);
  useEffect(() => {
    const page = location.pathname.startsWith("/jobs/") ? "Job details" : location.pathname.startsWith("/companies/") ? "Company profile" :
      NAVIGATION.flatMap(([, links]) => links).find(([path]) => path === location.pathname)?.[1];
    document.title = page ? `${page} · InternRadar` : "InternRadar · Internships and fresher roles";
  }, [location.pathname]);
  useEffect(() => persist("internradar:saved", JSON.stringify(localSaved)), [localSaved]);
  useEffect(() => {
    if (!supabase) return;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setAuthLoading(false);
    });
    return () => subscription.unsubscribe();
  }, []);
  useEffect(() => {
    if (THEMES.has(loadedPreference)) {
      setTheme(loadedPreference);
      persist("internradar:theme", loadedPreference);
    }
  }, [loadedPreference, session?.user?.id]);
  useEffect(() => {
    if (!menuOpen) return;
    function escape(event) { if (event.key === "Escape") setMenuOpen(false); }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [menuOpen]);

  async function applyTheme(value, sync = false) {
    setTheme(value);
    persist("internradar:theme", value);
    if (!sync || !token) return;
    try {
      await api("/api/global/account/preferences", { method: "PATCH", token, body: { theme: value } });
      accountResource.reload();
    } catch (error) {
      setActionError(error.message);
    }
  }

  function isSaved(id) {
    return [...(account?.saved || []), ...localSaved].some((item) => String(item.id) === String(id));
  }

  async function toggleAccountItem(collection, id, exists) {
    const key = `${collection}:${id}`;
    if (!token || activeMutations.current.has(key)) return false;
    activeMutations.current.add(key);
    setBusy(key); setActionError("");
    try {
      await api(`/api/global/account/${collection}/${encodeURIComponent(id)}`, { method: exists ? "DELETE" : "PUT", token });
      accountResource.reload();
      return true;
    } catch (error) {
      setActionError(error.message);
      return false;
    } finally {
      activeMutations.current.delete(key);
      setBusy((current) => current === key ? "" : current);
    }
  }

  async function toggleSaved(job) {
    const id = String(job.id);
    const inAccount = account?.saved?.some((item) => String(item.id) === id);
    const inBrowser = localSaved.some((item) => String(item.id) === id);
    if (token && (!inBrowser || inAccount)) {
      if (!await toggleAccountItem("saved", id, inAccount)) return;
    }
    if (!token || inBrowser) {
      setLocalSaved((current) => current.some((item) => String(item.id) === id)
        ? current.filter((item) => String(item.id) !== id)
        : [{ ...job, id, applyUrl: job.application_url || job.applyUrl }, ...current].slice(0, 150));
    }
  }

  function saveHistory(query, filters) {
    if (!token) return;
    api("/api/global/account/history", { method: "POST", token, body: { query, filters } })
      .then(accountResource.reload)
      .catch((error) => setActionError(error.message));
  }

  async function signOut() {
    if (!supabase) return;
    const result = await supabase.auth.signOut();
    if (result.error) setActionError(result.error.message);
    else navigate("/");
  }

  return <PlatformContext.Provider value={{
    location, navigate, theme, applyTheme, adminToken, setAdminToken, session, authLoading, account,
    accountResource, localSaved, isSaved, toggleSaved, toggleAccountItem, busy, saveHistory, signOut,
  }}>
    {publicPage ? <PublicSearch companyId={companyId} /> : <div className={`ir-app ${dark ? "ir-dark" : ""}`}>
      <a href="#app-main" className="ir-skip">Skip to content</a>
      <Sidebar open={menuOpen} close={() => setMenuOpen(false)} />
      <div className="ir-workspace">
        <Header menuOpen={menuOpen} toggleMenu={() => setMenuOpen(!menuOpen)} dark={dark} />
        <main id="app-main" className="ir-content" tabIndex={-1}>
          {actionError && <div className="ir-page ir-action-error"><ErrorBox error={actionError} /><button type="button" className="ir-icon-button" aria-label="Dismiss error" onClick={() => setActionError("")}><X size={16} /></button></div>}
          <ActivePage LegacyManage={LegacyManage} SourceManage={SourceManage} />
        </main>
        <footer className="ir-footer"><span>InternRadar</span><span>Application links open on official career sites.</span></footer>
      </div>
    </div>}
  </PlatformContext.Provider>;
}
