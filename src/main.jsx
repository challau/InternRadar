import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  ArrowUpRight,
  Building2,
  Clock3,
  Globe2,
  MapPin,
  Moon,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Sun,
  X,
} from "lucide-react";
import "./app.css";

const ROLES_PER_PAGE = 24;
const COMPANIES_INITIAL_RENDER = 60;
const COMPANIES_RENDER_STEP = 120;
const REFRESH_INTERVAL_MS = 15_000;

async function fetchJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.error || `Request failed (${response.status}).`);
  }
  return data;
}

function formatRelative(iso) {
  if (!iso) return "Queued";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "Queued";
  const diffMin = Math.round((ts - Date.now()) / 60_000);
  if (Math.abs(diffMin) < 1) return "Just now";
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (Math.abs(diffMin) < 60) return rtf.format(diffMin, "minute");
  const diffHr = Math.round(diffMin / 60);
  if (Math.abs(diffHr) < 24) return rtf.format(diffHr, "hour");
  return rtf.format(Math.round(diffHr / 24), "day");
}

function formatDate(iso) {
  if (!iso) return "Not specified";
  const d = new Date(iso);
  if (Number.isNaN(d.valueOf())) return "Not specified";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(d);
}

function initialsFor(name = "") {
  const words = String(name).trim().split(/\s+/).filter(Boolean);
  return words.slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
}

function labelWorkMode(mode) {
  if (mode === "remote") return "Remote";
  if (mode === "hybrid") return "Hybrid";
  if (mode === "onsite") return "On-site";
  return null;
}

function companyStatusLabel(company) {
  if (company.activeRoleCount > 0) {
    const parts = [];
    if (company.internshipCount > 0) {
      parts.push(`${company.internshipCount} internship${company.internshipCount === 1 ? "" : "s"}`);
    }
    if (company.fresherCount > 0) {
      parts.push(`${company.fresherCount} fresher`);
    }
    return { text: parts.join(" · "), tone: "live" };
  }
  switch (company.status) {
    case "monitored":
      return { text: "Monitored hourly · 0 open roles", tone: "live" };
    case "pending_sync":
      return { text: "Board queued for hourly sync", tone: "neutral" };
    case "sync_failed":
      return { text: "Hourly check retrying", tone: "failed" };
    case "careers_portal":
      return { text: "Careers page found · Hourly check", tone: "neutral" };
    case "checked":
      return { text: "Website checked · Hourly monitor", tone: "neutral" };
    default:
      return { text: "Monitored hourly", tone: "neutral" };
  }
}

function useLightDismissDialog(open, onClose) {
  const ref = useRef(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const handleClose = () => onClose();
    dialog.addEventListener("close", handleClose);

    let cleanupClick = null;
    if (!("closedBy" in HTMLDialogElement.prototype)) {
      const onClick = (event) => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        const inside =
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width;
        if (!inside) dialog.close();
      };
      dialog.addEventListener("click", onClick);
      cleanupClick = () => dialog.removeEventListener("click", onClick);
    }

    return () => {
      dialog.removeEventListener("close", handleClose);
      cleanupClick?.();
    };
  }, [onClose]);

  return ref;
}

function App() {
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem("internradar:theme") || "dark";
    } catch {
      return "dark";
    }
  });
  const [view, setView] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("view") === "companies" ? "companies" : "roles";
  });
  const [draftQuery, setDraftQuery] = useState(() => new URLSearchParams(window.location.search).get("q") || "");
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.search).get("q") || "");
  const [roleType, setRoleType] = useState("all");
  const [selectedCompanyId, setSelectedCompanyId] = useState("");
  const [rolesPage, setRolesPage] = useState(1);

  const [companyFilter, setCompanyFilter] = useState("all");
  const [companyRenderLimit, setCompanyRenderLimit] = useState(COMPANIES_INITIAL_RENDER);

  const [status, setStatus] = useState(null);
  const [rolesData, setRolesData] = useState(null);
  const [rolesLoading, setRolesLoading] = useState(true);
  const [rolesError, setRolesError] = useState("");

  const [allCompanies, setAllCompanies] = useState([]);
  const [companiesLoaded, setCompaniesLoaded] = useState(false);
  const [companiesLoading, setCompaniesLoading] = useState(true);
  const [companiesError, setCompaniesError] = useState("");

  const [activeCompanyDetail, setActiveCompanyDetail] = useState(null);
  const [companyModalOpen, setCompanyModalOpen] = useState(false);
  const [companyBusy, setCompanyBusy] = useState(false);
  const [companyCheckMsg, setCompanyCheckMsg] = useState("");
  const [connectBoardUrl, setConnectBoardUrl] = useState("");

  const [activeRole, setActiveRole] = useState(null);
  const [monitorModalOpen, setMonitorModalOpen] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addForm, setAddForm] = useState({ name: "", website: "", careerUrl: "", country: "" });
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState("");

  useEffect(() => {
    try {
      localStorage.setItem("internradar:theme", theme);
    } catch {}
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "light" ? "#f4f7f6" : "#0d1312");
  }, [theme]);

  const loadStatus = useCallback(async () => {
    try {
      const next = await fetchJson("/api/status");
      setStatus(next);
    } catch {}
  }, []);

  const loadAllCompanies = useCallback(async () => {
    try {
      const payload = await fetchJson("/api/companies?limit=all");
      setAllCompanies(Array.isArray(payload?.items) ? payload.items : []);
      setCompaniesLoaded(true);
      setCompaniesError("");
    } catch (err) {
      setCompaniesError(err.message);
    } finally {
      setCompaniesLoading(false);
    }
  }, []);

  const loadRoles = useCallback(async (silent = false) => {
    if (!silent) setRolesLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(rolesPage),
        limit: String(ROLES_PER_PAGE),
        roleType,
      });
      if (query.trim()) params.set("q", query.trim());
      if (selectedCompanyId) params.set("companyId", selectedCompanyId);
      const data = await fetchJson(`/api/roles?${params}`);
      setRolesData(data);
      setRolesError("");
    } catch (err) {
      setRolesError(err.message);
    } finally {
      setRolesLoading(false);
    }
  }, [query, roleType, selectedCompanyId, rolesPage]);

  useEffect(() => {
    void loadStatus();
    void loadAllCompanies();
  }, [loadStatus, loadAllCompanies]);

  useEffect(() => {
    void loadRoles(false);
  }, [loadRoles]);

  // Dynamic live refresh every 15s while visible without page reload.
  useEffect(() => {
    let ticks = 0;
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      ticks++;
      void loadStatus();
      void loadRoles(true);
      if (ticks % 4 === 0) void loadAllCompanies();
    }, REFRESH_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [loadStatus, loadRoles, loadAllCompanies]);

  // Sync URL cleanly for shareable searches / tab state.
  useEffect(() => {
    const next = new URLSearchParams();
    if (view === "companies") next.set("view", "companies");
    if (query.trim()) next.set("q", query.trim());
    const qs = next.toString();
    const target = qs ? `?${qs}` : window.location.pathname;
    window.history.replaceState(null, "", target);
  }, [view, query]);

  const filteredCompanies = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return allCompanies.filter((company) => {
      if (companyFilter === "with_openings" && company.activeRoleCount <= 0) return false;
      if (companyFilter === "monitored" && !company.provider) return false;
      if (companyFilter === "india" && !company.indiaWatchlist && (company.country || "").toLowerCase() !== "india") {
        return false;
      }
      if (!needle) return true;
      return `${company.name} ${company.country || ""} ${company.category || ""}`.toLowerCase().includes(needle);
    });
  }, [allCompanies, companyFilter, query]);

  const visibleCompanies = useMemo(
    () => filteredCompanies.slice(0, companyRenderLimit),
    [filteredCompanies, companyRenderLimit],
  );

  function submitSearch(event) {
    event?.preventDefault();
    setQuery(draftQuery.trim());
    setRolesPage(1);
    setCompanyRenderLimit(COMPANIES_INITIAL_RENDER);
  }

  function handleSearchKeyDown(event) {
    if (event.key === "Enter") {
      if (event.isComposing || event.keyCode === 229) {
        event.preventDefault();
      }
    }
  }

  function clearSearch() {
    setDraftQuery("");
    setQuery("");
    setSelectedCompanyId("");
    setRolesPage(1);
    setCompanyRenderLimit(COMPANIES_INITIAL_RENDER);
  }

  const openCompanyModal = useCallback(async (companyId) => {
    setCompanyCheckMsg("");
    setConnectBoardUrl("");
    setCompanyModalOpen(true);
    setCompanyBusy(true);
    try {
      const detail = await fetchJson(`/api/companies/${encodeURIComponent(companyId)}`);
      setActiveCompanyDetail(detail);
    } catch (err) {
      setCompanyCheckMsg(err.message);
    } finally {
      setCompanyBusy(false);
    }
  }, []);

  async function runImmediateCheck(companyId) {
    setCompanyBusy(true);
    setCompanyCheckMsg("Running live hourly check...");
    try {
      const updated = await fetchJson(`/api/companies/${encodeURIComponent(companyId)}/check`, {
        method: "POST",
      });
      setActiveCompanyDetail(updated);
      setCompanyCheckMsg(
        updated.activeRoleCount > 0
          ? `Found ${updated.internshipCount} internship(s) and ${updated.fresherCount} fresher role(s).`
          : updated.lastError || "Check completed. No internship or fresher openings found right now.",
      );
      void loadStatus();
      void loadAllCompanies();
      void loadRoles(true);
    } catch (err) {
      setCompanyCheckMsg(err.message);
    } finally {
      setCompanyBusy(false);
    }
  }

  async function attachBoardToCompany(event) {
    event.preventDefault();
    if (!activeCompanyDetail || !connectBoardUrl.trim()) return;
    setCompanyBusy(true);
    setCompanyCheckMsg("Connecting career board and syncing...");
    try {
      const updated = await fetchJson("/api/companies", {
        method: "POST",
        body: {
          name: activeCompanyDetail.name,
          website: activeCompanyDetail.website || undefined,
          careerUrl: connectBoardUrl.trim(),
        },
      });
      setActiveCompanyDetail(updated);
      setConnectBoardUrl("");
      setCompanyCheckMsg(`Board connected (${updated.provider || "verified"}). Synced ${updated.activeRoleCount} early-career roles.`);
      void loadStatus();
      void loadAllCompanies();
      void loadRoles(true);
    } catch (err) {
      setCompanyCheckMsg(err.message);
    } finally {
      setCompanyBusy(false);
    }
  }

  async function handleAddCompany(event) {
    event.preventDefault();
    setAddBusy(true);
    setAddError("");
    try {
      const created = await fetchJson("/api/companies", {
        method: "POST",
        body: {
          name: addForm.name.trim(),
          website: addForm.website.trim() || undefined,
          careerUrl: addForm.careerUrl.trim() || undefined,
          country: addForm.country.trim() || undefined,
        },
      });
      setAddModalOpen(false);
      setAddForm({ name: "", website: "", careerUrl: "", country: "" });
      void loadStatus();
      void loadAllCompanies();
      void loadRoles(true);
      await openCompanyModal(created.id);
    } catch (err) {
      setAddError(err.message);
    } finally {
      setAddBusy(false);
    }
  }

  async function toggleMonitoring() {
    try {
      const next = await fetchJson("/api/monitor/toggle", {
        method: "POST",
        body: { enabled: !status?.monitoringEnabled },
      });
      setStatus(next);
    } catch {}
  }

  async function refreshAllBoardsNow() {
    try {
      const res = await fetchJson("/api/monitor/refresh", { method: "POST" });
      if (res?.status) setStatus(res.status);
    } catch {}
  }

  const closeCompanyModal = useCallback(() => setCompanyModalOpen(false), []);
  const closeRoleModal = useCallback(() => setActiveRole(null), []);
  const closeMonitorModal = useCallback(() => setMonitorModalOpen(false), []);
  const closeAddModal = useCallback(() => setAddModalOpen(false), []);

  const companyDialogRef = useLightDismissDialog(companyModalOpen, closeCompanyModal);
  const roleDialogRef = useLightDismissDialog(Boolean(activeRole), closeRoleModal);
  const monitorDialogRef = useLightDismissDialog(monitorModalOpen, closeMonitorModal);
  const addDialogRef = useLightDismissDialog(addModalOpen, closeAddModal);

  const selectedCompanyChipName = useMemo(() => {
    if (!selectedCompanyId) return "";
    return allCompanies.find((c) => c.id === selectedCompanyId)?.name || "";
  }, [allCompanies, selectedCompanyId]);

  const roleTotalPages = rolesData ? Math.max(1, Math.ceil(rolesData.total / rolesData.pageSize)) : 1;

  return (
    <div className={`app-shell ${theme === "light" ? "theme-light" : ""}`}>
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>

      <header className="topbar">
        <div className="wrap topbar-inner">
          <a
            href="/"
            className="brand"
            onClick={(e) => {
              e.preventDefault();
              setView("roles");
              clearSearch();
            }}
          >
            <span className="brand-icon" aria-hidden="true">
              <Radar size={19} />
            </span>
            <span>InternRadar</span>
          </a>

          <nav className="main-nav" aria-label="Primary">
            <button
              type="button"
              className="nav-tab"
              aria-current={view === "roles" ? "page" : undefined}
              onClick={() => setView("roles")}
            >
              Internships &amp; Freshers
              <span className="nav-badge">{status ? status.totalRoles.toLocaleString() : "…"}</span>
            </button>
            <button
              type="button"
              className="nav-tab"
              aria-current={view === "companies" ? "page" : undefined}
              onClick={() => setView("companies")}
            >
              All Companies
              <span className="nav-badge">
                {status ? status.totalCompanies.toLocaleString() : allCompanies.length ? allCompanies.length.toLocaleString() : "…"}
              </span>
            </button>
          </nav>

          <div className="topbar-actions">
            <button
              type="button"
              className="monitor-pill"
              onClick={() => setMonitorModalOpen(true)}
              title="View hourly monitoring activity"
            >
              <span className={`pulse-dot ${status?.monitoringEnabled === false ? "paused" : ""}`} aria-hidden="true" />
              <span>
                {status?.activeCheckCompany
                  ? `Checking ${status.activeCheckCompany}`
                  : status?.monitoringEnabled === false
                    ? "Monitor paused"
                    : "Hourly monitor (1h)"}
              </span>
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
              onClick={() => setTheme((prev) => (prev === "light" ? "dark" : "light"))}
            >
              {theme === "light" ? <Moon size={18} /> : <Sun size={18} />}
            </button>
          </div>
        </div>
      </header>

      <section className="hero">
        <div className="wrap">
          <h1>Internships &amp; Fresher Roles</h1>
          <p className="hero-sub">
            {status ? `${status.totalCompanies.toLocaleString()} companies` : "All companies"} monitored every hour.
            Search bar filters strictly for verified internship and fresher openings.
          </p>

          <search>
            <form className="search-form" onSubmit={submitSearch}>
              <Search size={20} aria-hidden="true" />
              <label htmlFor="role-search" className="visually-hidden">
                Search internships, fresher roles, skills, or company names
              </label>
              <input
                id="role-search"
                name="q"
                type="search"
                value={draftQuery}
                onChange={(e) => {
                  const val = e.target.value;
                  setDraftQuery(val);
                  if (view === "companies") {
                    setQuery(val.trim());
                    setCompanyRenderLimit(COMPANIES_INITIAL_RENDER);
                  }
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder={
                  view === "companies"
                    ? "Search all 12,473 companies by name or country..."
                    : "Search internships & fresher roles (e.g. Software Intern, New Grad, Razorpay, Remote)..."
                }
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="search"
                maxLength={160}
              />
              {(draftQuery || query || selectedCompanyId) && (
                <button
                  type="button"
                  className="clear-btn"
                  aria-label="Clear search"
                  onClick={clearSearch}
                >
                  <X size={17} aria-hidden="true" />
                </button>
              )}
              <button type="submit" className="btn-primary">
                Search
              </button>
            </form>
          </search>

          {view === "roles" ? (
            <div className="filter-strip" role="group" aria-label="Role type filter">
              <button
                type="button"
                className="pill-btn"
                aria-pressed={roleType === "all"}
                onClick={() => {
                  setRoleType("all");
                  setRolesPage(1);
                }}
              >
                All Early-Career ({rolesData?.counts?.all?.toLocaleString() ?? status?.totalRoles?.toLocaleString() ?? "0"})
              </button>
              <button
                type="button"
                className="pill-btn"
                aria-pressed={roleType === "internship"}
                onClick={() => {
                  setRoleType("internship");
                  setRolesPage(1);
                }}
              >
                Internships only ({rolesData?.counts?.internship?.toLocaleString() ?? status?.totalInternships?.toLocaleString() ?? "0"})
              </button>
              <button
                type="button"
                className="pill-btn"
                aria-pressed={roleType === "fresher"}
                onClick={() => {
                  setRoleType("fresher");
                  setRolesPage(1);
                }}
              >
                Fresher roles only ({rolesData?.counts?.fresher?.toLocaleString() ?? status?.totalFreshers?.toLocaleString() ?? "0"})
              </button>
              {selectedCompanyId && (
                <button
                  type="button"
                  className="pill-btn"
                  aria-pressed="true"
                  onClick={() => {
                    setSelectedCompanyId("");
                    setRolesPage(1);
                  }}
                >
                  Company: {selectedCompanyChipName || "Selected"} <X size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          ) : (
            <div className="filter-strip" role="group" aria-label="Company filters">
              {[
                ["all", `All companies (${allCompanies.length.toLocaleString()})`],
                ["with_openings", `With internships & freshers (${status?.companiesWithOpenings?.toLocaleString() ?? 0})`],
                ["monitored", `Verified boards (${status?.monitoredBoardsCount?.toLocaleString() ?? 0})`],
                ["india", "India companies"],
              ].map(([id, text]) => (
                <button
                  key={id}
                  type="button"
                  className="pill-btn"
                  aria-pressed={companyFilter === id}
                  onClick={() => {
                    setCompanyFilter(id);
                    setCompanyRenderLimit(COMPANIES_INITIAL_RENDER);
                  }}
                >
                  {text}
                </button>
              ))}
              <button type="button" className="btn-secondary btn-sm" onClick={() => setAddModalOpen(true)}>
                <Plus size={15} aria-hidden="true" /> Add company
              </button>
            </div>
          )}
        </div>
      </section>

      <main id="main-content" className="wrap main-content" tabIndex={-1}>
        {view === "roles" && (
          <>
            {rolesError && (
              <div className="error-box" role="alert">
                <span>{rolesError}</span>
                <button type="button" className="btn-secondary btn-sm" onClick={() => loadRoles(false)}>
                  Retry
                </button>
              </div>
            )}

            {rolesData?.hiringCompanies?.length > 0 && !selectedCompanyId && (
              <section className="hiring-strip" aria-label="Companies displaying active internships and fresher roles">
                <div className="section-bar">
                  <div>
                    <h2>Companies with open internships &amp; freshers</h2>
                    <p className="section-meta">
                      Select a company to filter its openings, or click All Companies above to browse all{" "}
                      {status?.totalCompanies?.toLocaleString() || "12,473"} companies.
                    </p>
                  </div>
                </div>
                <div className="hiring-chips">
                  {rolesData.hiringCompanies.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className="company-chip"
                      aria-pressed={selectedCompanyId === c.id}
                      onClick={() => {
                        setSelectedCompanyId(c.id);
                        setRolesPage(1);
                      }}
                    >
                      <span>{c.name}</span>
                      <span className="chip-count">{c.total}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            <div className="section-bar">
              <div>
                <h2>
                  {query.trim()
                    ? `Results for "${query.trim()}"`
                    : selectedCompanyChipName
                      ? `${selectedCompanyChipName} · Internships & Freshers`
                      : "Live Internships & Fresher Openings"}
                </h2>
                <p className="section-meta" role="status">
                  {rolesData
                    ? `${rolesData.total.toLocaleString()} verified ${rolesData.total === 1 ? "opening" : "openings"} · Refreshes every hour`
                    : "Loading verified internship and fresher openings..."}
                </p>
              </div>
              {selectedCompanyId && (
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => openCompanyModal(selectedCompanyId)}
                >
                  View company hourly monitor
                </button>
              )}
            </div>

            {rolesLoading && !rolesData ? (
              <div className="empty-box" role="status">
                <p>Checking monitored company career feeds...</p>
              </div>
            ) : rolesData?.items?.length ? (
              <>
                <ul className="role-list">
                  {rolesData.items.map((job, idx) => {
                    const workMode = labelWorkMode(job.workMode);
                    return (
                      <li key={job.id} className={`role-card ${idx >= 10 ? "deferred-item" : ""}`}>
                        <span className="monogram" aria-hidden="true">
                          {initialsFor(job.companyName)}
                        </span>
                        <div className="role-main">
                          <div className="role-badges">
                            <span className={`badge ${job.roleType === "internship" ? "badge-internship" : "badge-fresher"}`}>
                              {job.roleType === "internship" ? "Internship" : "Fresher"}
                            </span>
                            {job.changeStatus === "new" && <span className="badge badge-new">New</span>}
                            {workMode && <span className="badge badge-muted">{workMode}</span>}
                          </div>
                          <button type="button" className="role-title-btn" onClick={() => setActiveRole(job)}>
                            {job.title}
                          </button>
                          <div>
                            <button
                              type="button"
                              className="role-company-btn"
                              onClick={() => openCompanyModal(job.companyId)}
                            >
                              <Building2 size={14} aria-hidden="true" />
                              {job.companyName}
                            </button>
                          </div>
                          <div className="role-meta">
                            {job.location && job.location !== "Not specified" && (
                              <span>
                                <MapPin size={14} aria-hidden="true" />
                                {job.location}
                              </span>
                            )}
                            <span>
                              <Clock3 size={14} aria-hidden="true" />
                              Verified {formatRelative(job.lastVerifiedAt)}
                            </span>
                          </div>
                        </div>
                        <div className="role-actions">
                          <button
                            type="button"
                            className="btn-secondary btn-sm"
                            onClick={() => setActiveRole(job)}
                          >
                            Details
                          </button>
                          <a
                            className="btn-primary btn-sm"
                            href={job.applyUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Apply <ArrowUpRight size={15} aria-hidden="true" />
                          </a>
                        </div>
                      </li>
                    );
                  })}
                </ul>

                {roleTotalPages > 1 && (
                  <div className="load-more-row">
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={rolesPage <= 1}
                      onClick={() => setRolesPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </button>
                    <span className="section-meta">
                      Page {rolesPage} of {roleTotalPages}
                    </span>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={rolesPage >= roleTotalPages}
                      onClick={() => setRolesPage((p) => Math.min(roleTotalPages, p + 1))}
                    >
                      Next
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="empty-box">
                <h3>No matching internships or fresher roles yet</h3>
                <p>
                  {query.trim()
                    ? "Try a broader role keyword, clear filters, or browse all companies to inspect or connect a career board."
                    : "The hourly monitor is actively syncing verified career boards. Check back in a few seconds or inspect companies."}
                </p>
                <div className="load-more-row">
                  {(query.trim() || selectedCompanyId || roleType !== "all") && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => {
                        clearSearch();
                        setRoleType("all");
                      }}
                    >
                      Show all internships &amp; freshers
                    </button>
                  )}
                  <button type="button" className="btn-primary" onClick={() => setView("companies")}>
                    Browse all companies
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {view === "companies" && (
          <>
            {companiesError && (
              <div className="error-box" role="alert">
                <span>{companiesError}</span>
                <button type="button" className="btn-secondary btn-sm" onClick={loadAllCompanies}>
                  Retry
                </button>
              </div>
            )}

            <div className="section-bar">
              <div>
                <h2>All Companies</h2>
                <p className="section-meta" role="status">
                  {companiesLoaded
                    ? `Showing ${visibleCompanies.length.toLocaleString()} of ${filteredCompanies.length.toLocaleString()} companies (${allCompanies.length.toLocaleString()} total loaded) · Every company monitored hourly`
                    : "Loading all companies..."}
                </p>
              </div>
            </div>

            {companiesLoading && !companiesLoaded ? (
              <div className="empty-box" role="status">
                <p>Loading all 12,473+ companies...</p>
              </div>
            ) : visibleCompanies.length ? (
              <>
                <ul className="company-grid">
                  {visibleCompanies.map((company, idx) => {
                    const info = companyStatusLabel(company);
                    return (
                      <li key={company.id} className={`company-card ${idx >= 12 ? "deferred-item" : ""}`}>
                        <div className="company-head">
                          <button
                            type="button"
                            className="company-head-btn"
                            onClick={() => openCompanyModal(company.id)}
                          >
                            <span className="monogram" aria-hidden="true">
                              {initialsFor(company.name)}
                            </span>
                            <span className="company-text">
                              <strong>{company.name}</strong>
                              <small>
                                {[company.country, company.category, company.provider].filter(Boolean).join(" · ") ||
                                  "Official directory"}
                              </small>
                            </span>
                          </button>
                        </div>

                        <div className="company-foot">
                          <span className={`company-status-text ${info.tone}`}>
                            <Clock3 size={13} aria-hidden="true" />
                            <span>
                              {info.text}
                              {company.lastCheckedAt ? ` · ${formatRelative(company.lastCheckedAt)}` : ""}
                            </span>
                          </span>
                          <button
                            type="button"
                            className={company.activeRoleCount > 0 ? "btn-primary btn-sm" : "btn-secondary btn-sm"}
                            onClick={() => openCompanyModal(company.id)}
                          >
                            {company.activeRoleCount > 0 ? "View internships" : "Check / Open"}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>

                {visibleCompanies.length < filteredCompanies.length && (
                  <div className="load-more-row">
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setCompanyRenderLimit((n) => n + COMPANIES_RENDER_STEP)}
                    >
                      Load {Math.min(COMPANIES_RENDER_STEP, filteredCompanies.length - visibleCompanies.length)} more companies
                    </button>
                    {filteredCompanies.length - visibleCompanies.length <= 2000 && (
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={() => setCompanyRenderLimit(filteredCompanies.length)}
                      >
                        Show all {filteredCompanies.length.toLocaleString()}
                      </button>
                    )}
                  </div>
                )}
              </>
            ) : (
              <div className="empty-box">
                <h3>No matching companies</h3>
                <p>Try another company name or add it directly to start hourly monitoring.</p>
                <div className="load-more-row">
                  <button type="button" className="btn-secondary" onClick={clearSearch}>
                    Clear search
                  </button>
                  <button type="button" className="btn-primary" onClick={() => setAddModalOpen(true)}>
                    <Plus size={15} aria-hidden="true" /> Add company
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </main>

      <footer className="site-footer">
        <div className="wrap footer-inner">
          <span>InternRadar · Local dynamic internship &amp; fresher search</span>
          <span>Every company monitored on a 1-hour cycle · Official employer links only</span>
        </div>
      </footer>

      {/* Company Details & Live Internships Modal */}
      <dialog ref={companyDialogRef} className="modal-dialog" closedby="any" aria-labelledby="company-dialog-title">
        {activeCompanyDetail && (
          <>
            <div className="modal-header">
              <div>
                <h2 id="company-dialog-title">{activeCompanyDetail.name}</h2>
                <div className="modal-meta-row">
                  {activeCompanyDetail.country && (
                    <span>
                      <Globe2 size={14} aria-hidden="true" /> {activeCompanyDetail.country}
                    </span>
                  )}
                  <span>
                    <Clock3 size={14} aria-hidden="true" /> Monitored every 1 hour · Last checked:{" "}
                    {formatRelative(activeCompanyDetail.lastCheckedAt)}
                  </span>
                  {activeCompanyDetail.website && (
                    <a href={activeCompanyDetail.website} target="_blank" rel="noopener noreferrer">
                      Website <ArrowUpRight size={13} aria-hidden="true" />
                    </a>
                  )}
                  {activeCompanyDetail.careersUrl && (
                    <a href={activeCompanyDetail.careersUrl} target="_blank" rel="noopener noreferrer">
                      Careers page <ArrowUpRight size={13} aria-hidden="true" />
                    </a>
                  )}
                </div>
              </div>
              <button type="button" className="icon-btn" aria-label="Close company details" onClick={closeCompanyModal}>
                <X size={18} />
              </button>
            </div>
            <div className="modal-body">
              <div className="section-bar">
                <div className="role-badges">
                  <span className="badge badge-internship">
                    {activeCompanyDetail.internshipCount} Internships
                  </span>
                  <span className="badge badge-fresher">
                    {activeCompanyDetail.fresherCount} Fresher Roles
                  </span>
                  {activeCompanyDetail.provider && (
                    <span className="badge badge-muted">Feed: {activeCompanyDetail.provider}</span>
                  )}
                </div>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  disabled={companyBusy}
                  onClick={() => runImmediateCheck(activeCompanyDetail.id)}
                >
                  <RefreshCw size={14} className={companyBusy ? "spin" : ""} aria-hidden="true" />
                  {companyBusy ? "Checking..." : "Check now"}
                </button>
              </div>

              {companyCheckMsg && (
                <p className="section-meta" role="status" style={{ marginBottom: 12 }}>
                  {companyCheckMsg}
                </p>
              )}

              {activeCompanyDetail.roles?.length ? (
                <ul className="role-list">
                  {activeCompanyDetail.roles.map((role) => (
                    <li key={role.id} className="role-card">
                      <span className="monogram" aria-hidden="true">
                        {role.roleType === "internship" ? "IN" : "FR"}
                      </span>
                      <div className="role-main">
                        <div className="role-badges">
                          <span className={`badge ${role.roleType === "internship" ? "badge-internship" : "badge-fresher"}`}>
                            {role.roleType === "internship" ? "Internship" : "Fresher"}
                          </span>
                          {labelWorkMode(role.workMode) && (
                            <span className="badge badge-muted">{labelWorkMode(role.workMode)}</span>
                          )}
                        </div>
                        <button type="button" className="role-title-btn" onClick={() => setActiveRole(role)}>
                          {role.title}
                        </button>
                        <div className="role-meta">
                          <span>
                            <MapPin size={14} aria-hidden="true" />
                            {role.location}
                          </span>
                        </div>
                      </div>
                      <div className="role-actions">
                        <a
                          className="btn-primary btn-sm"
                          href={role.applyUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Apply <ArrowUpRight size={14} aria-hidden="true" />
                        </a>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="empty-box">
                  <h3>No active internship or fresher roles found yet</h3>
                  <p>
                    {activeCompanyDetail.provider
                      ? "This official ATS board currently has 0 qualifying internship or fresher postings. It is checked automatically every hour."
                      : "No public ATS feed (Greenhouse, Lever, Ashby, SmartRecruiters, Workable, or Recruitee) was detected yet. You can check its website now or attach an official ATS board URL below."}
                  </p>
                </div>
              )}

              {!activeCompanyDetail.provider && (
                <form className="connect-form" onSubmit={attachBoardToCompany}>
                  <label htmlFor="connect-board-url">
                    Connect supported ATS career board URL (Greenhouse, Lever, Ashby, SmartRecruiters, Recruitee, Workable)
                  </label>
                  <input
                    id="connect-board-url"
                    type="url"
                    required
                    placeholder="https://boards.greenhouse.io/company or https://jobs.lever.co/company"
                    value={connectBoardUrl}
                    onChange={(e) => setConnectBoardUrl(e.target.value)}
                  />
                  <div>
                    <button type="submit" className="btn-primary btn-sm" disabled={companyBusy}>
                      Connect &amp; Monitor Hourly
                    </button>
                  </div>
                </form>
              )}
            </div>
          </>
        )}
      </dialog>

      {/* Role Description Modal */}
      <dialog ref={roleDialogRef} className="modal-dialog" closedby="any" aria-labelledby="role-dialog-title">
        {activeRole && (
          <>
            <div className="modal-header">
              <div>
                <div className="role-badges" style={{ marginBottom: 6 }}>
                  <span className={`badge ${activeRole.roleType === "internship" ? "badge-internship" : "badge-fresher"}`}>
                    {activeRole.roleType === "internship" ? "Internship" : "Fresher"}
                  </span>
                  {labelWorkMode(activeRole.workMode) && (
                    <span className="badge badge-muted">{labelWorkMode(activeRole.workMode)}</span>
                  )}
                </div>
                <h2 id="role-dialog-title">{activeRole.title}</h2>
                <div className="modal-meta-row">
                  <span>{activeRole.companyName}</span>
                  <span>{activeRole.location}</span>
                  <span>Posted: {formatDate(activeRole.postedAt)}</span>
                  <span>Verified: {formatRelative(activeRole.lastVerifiedAt)}</span>
                </div>
              </div>
              <button type="button" className="icon-btn" aria-label="Close role details" onClick={closeRoleModal}>
                <X size={18} />
              </button>
            </div>
            <div className="modal-body">
              <div className="role-actions">
                <a
                  className="btn-primary"
                  href={activeRole.applyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Apply on {activeRole.companyName} official site <ArrowUpRight size={16} aria-hidden="true" />
                </a>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    const cid = activeRole.companyId;
                    setActiveRole(null);
                    void openCompanyModal(cid);
                  }}
                >
                  All roles at {activeRole.companyName}
                </button>
              </div>
              <div className="description-block">
                {activeRole.description || "Visit the official application link above for full job details."}
              </div>
            </div>
          </>
        )}
      </dialog>

      {/* Hourly Monitor Status Modal */}
      <dialog ref={monitorDialogRef} className="modal-dialog" closedby="any" aria-labelledby="monitor-dialog-title">
        <div className="modal-header">
          <div>
            <h2 id="monitor-dialog-title">Hourly Company Monitor (Every 60 Minutes)</h2>
            <p className="section-meta">
              Automatically checks all companies every hour and collects only verified internship &amp; fresher roles.
            </p>
          </div>
          <button type="button" className="icon-btn" aria-label="Close monitor status" onClick={closeMonitorModal}>
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">
          <div className="section-bar">
            <div className="role-badges">
              <span className="badge badge-internship">
                {status?.totalInternships?.toLocaleString() ?? 0} Internships
              </span>
              <span className="badge badge-fresher">
                {status?.totalFreshers?.toLocaleString() ?? 0} Fresher roles
              </span>
              <span className="badge badge-muted">
                {status?.monitoredBoardsCount?.toLocaleString() ?? 0} ATS boards
              </span>
              <span className="badge badge-muted">
                {status?.checkedLastHourCount?.toLocaleString() ?? 0} checked in last hour
              </span>
            </div>
            <div className="role-actions">
              <button type="button" className="btn-secondary btn-sm" onClick={refreshAllBoardsNow}>
                <RefreshCw size={14} aria-hidden="true" /> Refresh boards now
              </button>
              <button type="button" className="btn-primary btn-sm" onClick={toggleMonitoring}>
                <Activity size={14} aria-hidden="true" />
                {status?.monitoringEnabled ? "Pause monitor" : "Resume monitor"}
              </button>
            </div>
          </div>

          <ul className="activity-list">
            {(status?.recentActivity || []).map((item) => (
              <li key={item.id}>
                <span>
                  <strong>{item.companyName}</strong> — {item.message}
                </span>
                <small>{formatRelative(item.at)}</small>
              </li>
            ))}
            {(!status?.recentActivity || status.recentActivity.length === 0) && (
              <li>
                <span>Waiting for initial hourly check events...</span>
              </li>
            )}
          </ul>
        </div>
      </dialog>

      {/* Add Company Modal */}
      <dialog ref={addDialogRef} className="modal-dialog" closedby="any" aria-labelledby="add-dialog-title">
        <div className="modal-header">
          <div>
            <h2 id="add-dialog-title">Add Company to Hourly Monitor</h2>
            <p className="section-meta">
              Add a company website or direct ATS career board to monitor every hour for internships and fresher roles.
            </p>
          </div>
          <button type="button" className="icon-btn" aria-label="Close add company dialog" onClick={closeAddModal}>
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">
          {addError && (
            <div className="error-box" role="alert">
              <span>{addError}</span>
            </div>
          )}
          <form className="connect-form" onSubmit={handleAddCompany}>
            <label htmlFor="add-company-name">
              Company name *
              <input
                id="add-company-name"
                required
                maxLength={120}
                placeholder="e.g. Figma"
                value={addForm.name}
                onChange={(e) => setAddForm((f) => ({ ...f, name: e.target.value }))}
              />
            </label>
            <label htmlFor="add-company-website">
              Official website (optional)
              <input
                id="add-company-website"
                type="url"
                placeholder="https://company.com"
                value={addForm.website}
                onChange={(e) => setAddForm((f) => ({ ...f, website: e.target.value }))}
              />
            </label>
            <label htmlFor="add-company-career">
              ATS career board URL (optional — Greenhouse, Lever, Ashby, SmartRecruiters, Recruitee, Workable)
              <input
                id="add-company-career"
                type="url"
                placeholder="https://boards.greenhouse.io/company"
                value={addForm.careerUrl}
                onChange={(e) => setAddForm((f) => ({ ...f, careerUrl: e.target.value }))}
              />
            </label>
            <label htmlFor="add-company-country">
              Country (optional)
              <input
                id="add-company-country"
                maxLength={80}
                placeholder="India, USA, etc."
                value={addForm.country}
                onChange={(e) => setAddForm((f) => ({ ...f, country: e.target.value }))}
              />
            </label>
            <div>
              <button type="submit" className="btn-primary" disabled={addBusy}>
                {addBusy ? "Adding & Checking..." : "Add & Monitor Hourly"}
              </button>
            </div>
          </form>
        </div>
      </dialog>
    </div>
  );
}

createRoot(document.getElementById("root")).render(<App />);
