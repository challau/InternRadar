import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, CircleAlert, Inbox, LoaderCircle } from "lucide-react";

export const PlatformContext = createContext(null);
export const usePlatform = () => useContext(PlatformContext);

export async function api(path, { token, body, ...options } = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      Accept: "application/json",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = response.headers.get("content-type")?.includes("application/json")
    ? await response.json()
    : null;
  if (!response.ok || (data === null && response.status !== 204)) {
    const error = new Error(data?.error || "The service is unavailable. Try again in a moment.");
    error.status = response.status;
    throw error;
  }
  return data;
}

export function useResource(path, token, pollMs = 0) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState({ path: null, token: null, data: null, error: "", loading: true });
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    let running = false;
    async function load(refresh = false) {
      if (running || controller.signal.aborted) return;
      running = true;
      if (!refresh) setState((current) => ({
        path, token, data: current.path === path && current.token === token ? current.data : null,
        error: "", loading: true,
      }));
      try {
        const data = await api(path, { token, signal: controller.signal });
        if (!controller.signal.aborted) setState({ path, token, data, error: "", loading: false });
      } catch (error) {
        if (!controller.signal.aborted) {
          setState((current) => ({
            path, token, data: refresh ? current.data : null, error: error.message, loading: false,
          }));
        }
      } finally {
        running = false;
      }
    }
    load();
    const timer = pollMs && setInterval(() => {
      if (document.visibilityState === "visible") load(true);
    }, pollMs);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [path, token, revision, pollMs]);
  if (!path) return { data: null, error: "", loading: false, reload };
  if (state.path !== path || state.token !== token) return { data: null, error: "", loading: true, reload };
  return { ...state, reload };
}

export function Link({ to, children, ...props }) {
  const { navigate } = usePlatform();
  return <a href={to} {...props} onClick={(event) => {
    props.onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to);
  }}>{children}</a>;
}

export function officialUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port ? url.href : null;
  } catch {
    return null;
  }
}

export function ExternalLink({ href, children, ...props }) {
  const url = officialUrl(href);
  return url ? (
    <a href={url} target="_blank" rel="noopener noreferrer" {...props}>
      {children} <ArrowUpRight size={14} aria-hidden="true" />
    </a>
  ) : null;
}

export function dateTime(value, options = {}) {
  const instant = value && new Date(value);
  if (!instant || Number.isNaN(instant.valueOf())) return "Not available";
  return new Intl.DateTimeFormat(undefined, {
    month: "short", day: "numeric", ...options,
  }).format(instant);
}

export function relativeTime(value, now = Date.now()) {
  const timestamp = value && Date.parse(value);
  if (!timestamp || !Number.isFinite(timestamp)) return "Not available";
  const minutes = (timestamp - now) / 60_000;
  if (Math.abs(minutes) < 1) return "Just now";
  const unit = Math.abs(minutes) < 60 ? ["minute", 1] : Math.abs(minutes) < 1440 ? ["hour", 60] : ["day", 1440];
  return new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(Math.round(minutes / unit[1]), unit[0]);
}

const statusNames = {
  active_monitoring: "Monitoring", sync_failed: "Sync failed", pending_verification: "Pending verification",
  not_tested: "Pending verification", needs_review: "Needs review", full_time: "Full-time",
  part_time: "Part-time", smartrecruiters: "SmartRecruiters", ai_ml: "AI / ML", fde: "Forward deployed",
  onsite: "On-site", graduate: "Graduate program", unknown: "Unknown",
};

export function label(value) {
  if (!value) return "Not specified";
  const text = String(value);
  return statusNames[text] || text.replace(/_/g, " ").replace(/^./, (first) => first.toUpperCase());
}

export function Status({ value }) {
  return <span className={`ir-status ir-status-${String(value || "unknown").replace(/[^a-z_]/g, "")}`}><i />{label(value)}</span>;
}

export function PageHeading({ title, description, children }) {
  return (
    <div className="ir-page-heading">
      <div><h1>{title}</h1>{description && <p>{description}</p>}</div>
      {children && <div className="ir-page-actions">{children}</div>}
    </div>
  );
}

export function Empty({ title, children, icon: Icon = Inbox, action }) {
  return <div className="ir-empty"><span><Icon size={21} /></span><h3>{title}</h3>{children && <p>{children}</p>}{action}</div>;
}

export function ErrorBox({ error, retry }) {
  if (!error) return null;
  return <div className="ir-error" role="alert"><CircleAlert size={17} /><span>{error}</span>
    {retry && <button className="ir-button" onClick={retry}>Retry</button>}
  </div>;
}

export function Skeleton({ count = 4 }) {
  return <div className="ir-skeleton-list" aria-label="Loading" aria-busy="true">
    {Array.from({ length: count }, (_, index) => <div key={index} className="ir-skeleton"><i /><i /></div>)}
  </div>;
}

export function LoadingIcon() {
  return <LoaderCircle size={15} className="ir-spin" aria-hidden="true" />;
}

export function Pagination({ page, pageSize, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages === 1 && page <= 1) return null;
  return <nav className="ir-pagination" aria-label="Results pages">
    <span>Page {page.toLocaleString()} of {pages.toLocaleString()}</span>
    <button className="ir-button" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft size={15} /> Previous</button>
    <button className="ir-button" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next <ChevronRight size={15} /></button>
  </nav>;
}

export function Monogram({ text = "", seed = text }) {
  const index = [...String(seed)].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 6;
  const initials = String(text).trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
  return <span className={`ir-monogram ir-monogram-${index}`} aria-hidden="true">{initials || "?"}</span>;
}
