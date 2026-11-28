import React, { useState } from "react";
import { ArrowRight, Bell, Bookmark, BriefcaseBusiness, Check, Clock3, Mail, Radar, Settings, Star } from "lucide-react";
import { supabase } from "./supabase.js";
import {
  api, dateTime, Empty, ErrorBox, label, Link, LoadingIcon, Monogram, PageHeading, Skeleton,
  usePlatform,
} from "./platform-ui.jsx";
import { JobList } from "./platform-jobs.jsx";

export function AuthPage() {
  const { location, session, authLoading, navigate } = usePlatform();
  const params = new URLSearchParams(location.search);
  const register = params.get("mode") === "register";
  const requested = params.get("next");
  const next = requested?.startsWith("/") && !requested.startsWith("//") && !requested.includes("\\")
    ? requested : "/dashboard";
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function submit(event) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const credentials = { email: email.trim(), password };
      const { data, error } = register
        ? await supabase.auth.signUp({
          ...credentials, options: { emailRedirectTo: `${window.location.origin}/login?next=${encodeURIComponent(next)}` },
        })
        : await supabase.auth.signInWithPassword(credentials);
      if (error) throw error;
      if (data.session) navigate(next, { replace: true });
      else setMessage("Check your inbox to confirm your email and finish signing up.");
    } catch (error) {
      setError(error.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="ir-auth">
    <div className="ir-panel ir-auth-panel">
      <span className="ir-auth-mark"><Radar size={24} /></span>
      <h1>{register ? "Create an account" : "Sign in to InternRadar"}</h1>
      <p>Keep your shortlist, applications, and alerts in one place.</p>
      {authLoading ? <Skeleton count={1} /> : session ? <>
        <p className="ir-auth-email">Signed in as {session.user.email}</p>
        <Link className="ir-button ir-button-primary" to={next}>Continue <ArrowRight size={15} /></Link>
      </> : <>
        {!supabase && <ErrorBox error="Accounts are unavailable until the public Supabase connection is configured." />}
        <ErrorBox error={error} />
        {message && <p className="ir-success-message" role="status"><Mail size={15} /> {message}</p>}
        <form className="ir-form-stack" onSubmit={submit}>
          <label>Email <input required type="email" maxLength={254} value={email} autoComplete="email" placeholder="you@example.com" onChange={(event) => setEmail(event.target.value)} /></label>
          <label>Password <input required type="password" minLength={register ? 8 : undefined} maxLength={128} value={password} autoComplete={register ? "new-password" : "current-password"} onChange={(event) => setPassword(event.target.value)} /></label>
          <button className="ir-button ir-button-primary" disabled={!supabase || busy}>{busy ? <LoadingIcon /> : register ? "Create account" : "Sign in"} <ArrowRight size={15} /></button>
        </form>
        <p className="ir-auth-switch">{register ? "Already registered?" : "New to InternRadar?"} <Link to={`/login?${new URLSearchParams({ ...(register ? {} : { mode: "register" }), next })}`} onClick={() => { setMessage(""); setError(""); setPassword(""); }}>{register ? "Sign in" : "Create an account"}</Link></p>
      </>}
    </div>
  </section>;
}

export function AccountJobs({ kind }) {
  const { account, accountResource, authLoading, session, localSaved } = usePlatform();
  const saved = kind === "saved";
  const title = saved ? "Saved jobs" : "Applied jobs";
  const subtitle = saved ? (session ? "Openings you’ve bookmarked." : "Your shortlist for this browser. Sign in to build an account shortlist.") : "Keep track of the jobs you’ve applied for.";
  const jobs = session ? account?.[kind] : saved ? localSaved : [];
  return <section className="ir-page">
    <PageHeading title={title} description={subtitle}>
      {!session && <Link className="ir-button" to={`/login?next=/${kind}`}>Sign in <ArrowRight size={15} /></Link>}
    </PageHeading>
    <ErrorBox error={accountResource.error} retry={accountResource.reload} />
    {authLoading || (session && accountResource.loading && !account) ? <Skeleton /> : jobs?.length ?
      <JobList items={jobs} /> : <Empty title={saved ? "No saved jobs" : "No applications tracked"} icon={saved ? Bookmark : BriefcaseBusiness}
        action={<Link className="ir-button" to="/jobs">Find jobs <ArrowRight size={15} /></Link>}>
        {saved ? "Bookmark an opening to find it here." : "Mark a job as applied from its details page."}
      </Empty>}
  </section>;
}

function PreferenceForm({ account }) {
  const { session, applyTheme, theme, accountResource } = usePlatform();
  const [state, setState] = useState({ busy: false, error: "", message: "" });
  const preferences = account?.preferences || {};
  async function save(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const graduation = fields.get("graduation_year");
    const nextTheme = fields.get("theme");
    setState({ busy: true, error: "", message: "" });
    try {
      await api("/api/global/account/preferences", { method: "PATCH", token: session.access_token, body: {
        theme: nextTheme, graduation_year: graduation ? Number(graduation) : null,
      } });
      applyTheme(nextTheme);
      accountResource.reload();
      setState({ busy: false, error: "", message: "Preferences saved." });
    } catch (cause) {
      setState({ busy: false, error: cause.message, message: "" });
    }
  }
  return <section className="ir-panel ir-account-panel">
    <div className="ir-section-header"><div><h2>Preferences</h2><p>{session.user.email}</p></div><Settings size={20} /></div>
    <ErrorBox error={state.error} />
    {state.message && <p role="status" className="ir-success-message">{state.message}</p>}
    <form className="ir-form-grid" onSubmit={save}>
      <label>Theme<select name="theme" defaultValue={preferences.theme || theme}><option value="system">System</option><option value="dark">Dark</option><option value="light">Light</option></select></label>
      <label>Graduation year<input name="graduation_year" type="number" min="2020" max="2100" step="1" placeholder="Optional" defaultValue={preferences.graduation_year || ""} /></label>
      <div className="ir-form-submit"><button className="ir-button ir-button-primary" disabled={state.busy}>{state.busy && <LoadingIcon />} Save preferences</button></div>
    </form>
  </section>;
}

function Favorites({ items = [] }) {
  const { toggleAccountItem, busy } = usePlatform();
  return <section className="ir-panel ir-account-panel">
    <div className="ir-section-header"><div><h2>Favorite companies</h2></div><Star size={19} /></div>
    {items.length ? <ul className="ir-account-list">{items.map((company) => <li key={company.id}>
      <Link to={`/companies/${encodeURIComponent(company.id)}`} className="ir-company-name"><Monogram text={company.name} /><div><strong>{company.name}</strong>{company.country && <small>{company.country}</small>}</div></Link>
      <button className="ir-button" onClick={() => toggleAccountItem("favorites", company.id, true)} disabled={busy === `favorites:${company.id}`}>Unfollow</button>
    </li>)}</ul> : <p className="ir-muted">Follow companies from their profiles.</p>}
  </section>;
}

function History({ items = [] }) {
  return <section className="ir-panel ir-account-panel">
    <div className="ir-section-header"><div><h2>Search history</h2></div><Clock3 size={19} /></div>
    {items.length ? <ul className="ir-account-list">{items.map((search, index) => {
      const params = new URLSearchParams(search.filters || {});
      if (search.query) params.set("q", search.query);
      return <li key={search.id || index}>
        <div><strong>{search.query || "Filtered search"}</strong><small>{dateTime(search.created_at, { hour: "numeric", minute: "2-digit" })}</small></div>
        <Link to={`/jobs?${params}`} className="ir-button">Run again <ArrowRight size={14} /></Link>
      </li>;
    })}</ul> : <p className="ir-muted">Searches you submit will appear here.</p>}
  </section>;
}

function Alerts({ account }) {
  const { session, accountResource } = usePlatform();
  const [status, setStatus] = useState({ busy: "", error: "", message: "" });
  async function add(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const { query, channel, country, type, work_mode } = Object.fromEntries(new FormData(form));
    const filters = Object.fromEntries(Object.entries({ country: country.trim(), type, work_mode }).filter(([, value]) => value));
    if (!query.trim() && !Object.keys(filters).length) {
      setStatus({ busy: "", error: "Enter a role or choose at least one filter.", message: "" });
      return;
    }
    setStatus({ busy: "add", error: "", message: "" });
    try {
      await api("/api/global/account/alerts", { token: session.access_token, method: "POST", body: { query: query.trim(), filters, channel, enabled: true } });
      form.reset();
      accountResource.reload();
      setStatus({ busy: "", error: "", message: "Job alert created." });
    } catch (cause) {
      setStatus({ busy: "", error: cause.message, message: "" });
    }
  }
  async function remove(id) {
    setStatus({ busy: String(id), error: "", message: "" });
    try {
      await api(`/api/global/account/alerts/${encodeURIComponent(id)}`, { token: session.access_token, method: "DELETE" });
      accountResource.reload();
      setStatus({ busy: "", error: "", message: "Job alert removed." });
    } catch (cause) {
      setStatus({ busy: "", error: cause.message, message: "" });
    }
  }
  return <section className="ir-panel ir-account-panel">
    <div className="ir-section-header"><div><h2>Job alerts</h2><p>Get notified when new openings match your criteria.</p></div><Bell size={19} /></div>
    <ErrorBox error={status.error} />
    {status.message && <p className="ir-success-message" role="status">{status.message}</p>}
    <form className="ir-form-grid" onSubmit={add}>
      <label>Role or keywords<input name="query" maxLength={120} placeholder="Software Engineer Intern" /></label>
      <label>Country<input name="country" maxLength={80} placeholder="Any country" /></label>
      <label>Employment<select name="type"><option value="">Any employment</option>{["internship", "full_time", "part_time", "contract", "graduate", "apprenticeship", "fresher"].map((type) => <option key={type} value={type}>{label(type)}</option>)}</select></label>
      <label>Work arrangement<select name="work_mode"><option value="">Any arrangement</option>{["remote", "hybrid", "onsite"].map((mode) => <option key={mode} value={mode}>{label(mode)}</option>)}</select></label>
      <label>Delivery<select name="channel"><option value="in_app">In-app</option><option value="email">Email</option></select></label>
      <div className="ir-form-submit"><button className="ir-button ir-button-primary" disabled={status.busy === "add"}>{status.busy === "add" ? <LoadingIcon /> : <Bell size={15} />} Create alert</button></div>
    </form>
    {account?.alerts?.length > 0 && <ul className="ir-account-list">{account.alerts.map((alert) => <li key={alert.id}>
      <div><strong>{alert.query || "Filtered alert"}</strong><small>{[alert.channel === "email" ? "Email" : "In-app", ...Object.values(alert.filters || {}).map(label)].join(" · ")}</small></div>
      <button className="ir-button" onClick={() => remove(alert.id)} disabled={status.busy === String(alert.id)}>Remove</button>
    </li>)}</ul>}
  </section>;
}

function Notifications({ items = [] }) {
  const { session, accountResource } = usePlatform();
  const [error, setError] = useState("");
  async function read(id) {
    setError("");
    try {
      await api(`/api/global/account/notifications/${encodeURIComponent(id)}/read`, { token: session.access_token, method: "POST" });
      accountResource.reload();
    } catch (cause) {
      setError(cause.message);
    }
  }
  return <section className="ir-panel ir-account-panel">
    <div className="ir-section-header"><div><h2>Notifications</h2></div><Mail size={19} /></div>
    <ErrorBox error={error} />
    {items.length ? <ul className="ir-account-list">{items.map((item) => <li key={item.id} className={!item.read_at ? "ir-notification-new" : ""}>
      <div><strong>{item.job_id ? <Link to={`/jobs/${encodeURIComponent(item.job_id)}`}>{item.title || item.message || "New matching opening"}</Link> : item.title || item.message || "New matching opening"}</strong><small>{dateTime(item.created_at, { hour: "numeric", minute: "2-digit" })}</small></div>
      {!item.read_at && <button className="ir-button" onClick={() => read(item.id)}><Check size={14} /> Mark as read</button>}
    </li>)}</ul> : <p className="ir-muted">New jobs that match your in-app alerts will appear here.</p>}
  </section>;
}

export function SettingsPage() {
  const { account, accountResource, authLoading, session, signOut, location } = usePlatform();
  const tab = new URLSearchParams(location.search).get("view") || "account";
  return <section className="ir-page">
    <PageHeading title="Settings" description="Manage your account, job alerts, and preferences.">
      {session && <button className="ir-button" onClick={signOut}>Sign out</button>}
    </PageHeading>
    {authLoading ? <Skeleton /> : !session ? <Empty title="Sign in to manage your account" icon={Settings}
      action={<Link to={`/login?next=${encodeURIComponent(`/settings${location.search}`)}`} className="ir-button ir-button-primary">Sign in <ArrowRight size={15} /></Link>}>
      Save applications, follow companies, and create job alerts.
    </Empty> : <>
      <nav className="ir-tabs" aria-label="Settings views">
        <Link to="/settings" aria-current={tab === "account" ? "page" : undefined}>Account</Link>
        <Link to="/settings?view=alerts" aria-current={tab === "alerts" ? "page" : undefined}>Job alerts</Link>
        <Link to="/settings?view=history" aria-current={tab === "history" ? "page" : undefined}>Search history</Link>
      </nav>
      <ErrorBox error={accountResource.error} retry={accountResource.reload} />
      {accountResource.loading && !account ? <Skeleton /> : <div className="ir-settings-grid">
        {tab === "account" && <><PreferenceForm key={account?.preferences?.updated_at || "preferences"} account={account} /><Favorites items={account?.favorites} /></>}
        {tab === "alerts" && <><Alerts account={account} /><Notifications items={account?.notifications} /></>}
        {tab === "history" && <History items={account?.history} />}
      </div>}
    </>}
  </section>;
}
