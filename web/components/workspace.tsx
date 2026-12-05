"use client";

import Link from "next/link";
import {
  Activity,
  ArrowRight,
  Bookmark,
  BriefcaseBusiness,
  Building2,
  ExternalLink,
  Radar,
  Search,
} from "lucide-react";
import { type FormEvent, type ReactNode, createContext, useContext, useState } from "react";
import {
  api,
  type Company,
  fmt,
  type Job,
  type List,
  type Log,
  type Notice,
  type Profile,
  readable,
  type Summary,
  useData,
} from "./data";

const OperatorContext = createContext(false);
type Filters = Record<string, string>;
const heading: Record<string, string> = {
  dashboard: "Overview",
  companies: "Company directory",
  jobs: "Open roles",
  tracked: "Tracked companies",
  monitoring: "Monitoring",
  logs: "Scan history",
  notifications: "Notifications",
  settings: "Workspace settings",
};
const arg = (value: Filters) => new URLSearchParams(value).toString();
const fieldValues = (form: HTMLFormElement) =>
  Object.fromEntries(
    [...new FormData(form).entries()]
      .filter(([, v]) => v !== "")
      .map(([k, v]) => [k, String(v)]),
  );
const num = (v: number | null) => (v == null ? "—" : v.toLocaleString());
type Resource<T> = { data?: T; error?: string; reload: () => void };

function Result<T>({
  resource,
  children,
}: {
  resource: Resource<T>;
  children: (data: T) => ReactNode;
}) {
  return (
    <>
      {resource.error && (
        <div role="alert" className="error">
          {resource.error} <button onClick={resource.reload}>Retry</button>
        </div>
      )}
      {resource.data
        ? children(resource.data)
        : !resource.error && (
            <p className="empty" role="status">
              Loading…
            </p>
          )}
    </>
  );
}
function Pager({
  data,
  path,
  filters,
}: {
  data: List<unknown>;
  path: string;
  filters: Filters;
}) {
  const pages = Math.max(1, Math.ceil(data.total / data.limit));
  return (
    <footer className="pager">
      <span>
        {num(data.total)} results · Page {data.page} of {pages}
      </span>
      <div>
        {data.page > 1 && (
          <Link
            href={path + "?" + arg({ ...filters, page: String(data.page - 1) })}
          >
            Previous
          </Link>
        )}
        {data.page < pages && (
          <Link
            href={path + "?" + arg({ ...filters, page: String(data.page + 1) })}
          >
            Next <ArrowRight size={14} />
          </Link>
        )}
      </div>
    </footer>
  );
}
function Action({
  label,
  run,
}: {
  label: string;
  run: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <span className="action">
      <button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            await run();
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Working…" : label}
      </button>
      {error && <small role="alert">{error}</small>}
    </span>
  );
}
function SearchBox({
  path,
  placeholder,
  filters = {},
}: {
  path: string;
  placeholder: string;
  filters?: Filters;
}) {
  return (
    <form action={path} className="searchbox" role="search">
      <Search size={20} />
      <input
        type="search"
        name="q"
        aria-label={placeholder}
        placeholder={placeholder}
        maxLength={180}
        defaultValue={filters.q}
      />
      <button className="primary">Search</button>
    </form>
  );
}
function JobRows({ items }: { items: Job[] }) {
  return items.length ? (
    <div className="rows">
      {items.map((j) => (
        <Link className="row" key={j.id} href={"/jobs/" + j.id}>
          <div>
            <strong>{j.payload.title}</strong>
            <small>
              {j.company} · {j.payload.location_text || "Location unspecified"}
            </small>
          </div>
          <span className="chip">{readable(j.payload.job_type)}</span>
        </Link>
      ))}
    </div>
  ) : (
    <p className="empty">
      No matching roles. Try another search or check the scan history.
    </p>
  );
}
function LogTable({ items }: { items: Log[] }) {
  return items.length ? (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            {[
              "Company",
              "Outcome",
              "Started",
              "Duration",
              "Found",
              "New",
              "Updated",
              "Closed",
            ].map((k) => (
              <th key={k}>{k}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((l) => (
            <tr key={l.id}>
              <td>
                <Link href={"/companies/" + l.company_id}>{l.company}</Link>
                <small>{l.provider}</small>
              </td>
              <td>
                <b className={"state " + l.status}>{l.status}</b>
                {l.error && <small className="failure">{l.error}</small>}
              </td>
              <td>{fmt(l.started_at)}</td>
              <td>
                {l.duration_ms == null
                  ? "—"
                  : (l.duration_ms / 1000).toFixed(1) + " s"}
              </td>
              {[l.found, l.added, l.updated, l.closed].map((v, i) => (
                <td key={i}>{num(v)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <p className="empty">No scans recorded yet.</p>
  );
}
function Overview() {
  const stats = useData<Summary>("dashboard", 15),
    jobs = useData<List<Job>>("jobs?limit=5", 30),
    logs = useData<List<Log>>("monitoring/logs?limit=5", 15);
  return (
    <>
      <div className="hero">
        <div>
          <h2>Find your next role</h2>
          <p>
            Search internships and early-career openings from employer career
            boards.
          </p>
          <SearchBox path="/jobs" placeholder="Search job titles" />
        </div>
        <Radar className="hero-radar" strokeWidth={0.7} aria-hidden="true" />
      </div>
      <Result resource={stats}>
        {(s) => (
          <>
            <div className="metrics">
              {(
                [
                  [Bookmark, "Tracked companies", s.tracked, "/tracked"],
                  [
                    BriefcaseBusiness,
                    "Jobs discovered",
                    s.discovered,
                    "/jobs?status=all",
                  ],
                  [Building2, "Active openings", s.active, "/jobs"],
                  [Activity, "New in 24 hours", s.new, "/jobs?new_only=true&status=all"],
                ] as const
              ).map(([Icon, label, value, url]) => (
                <Link href={url} key={label}>
                  <Icon size={18} />
                  <small>{label}</small>
                  <strong>{num(value)}</strong>
                </Link>
              ))}
            </div>
            <section className="panel">
              <div className="sectionhead">
                <h2>Monitoring activity</h2>
                <Link href="/monitoring">
                  View monitoring <ArrowRight size={15} />
                </Link>
              </div>
              <div className="facts">
                {[
                  ["Successful scans", num(s.successful)],
                  ["Failed scans", num(s.failed)],
                  ["Last successful scan", fmt(s.last_success)],
                  ["Next scheduled scan", fmt(s.next_scan)],
                ].map(([k, v]) => (
                  <div key={k}>
                    <small>{k}</small>
                    <strong>{v}</strong>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </Result>
      <section className="panel">
        <div className="sectionhead">
          <h2>Recently discovered roles</h2>
          <Link href="/jobs">
            All roles <ArrowRight size={15} />
          </Link>
        </div>
        <Result resource={jobs}>{(r) => <JobRows items={r.items} />}</Result>
      </section>
      <section className="panel">
        <div className="sectionhead">
          <h2>Recent scans</h2>
          <Link href="/logs">
            Scan history <ArrowRight size={15} />
          </Link>
        </div>
        <Result resource={logs}>{(r) => <LogTable items={r.items} />}</Result>
      </section>
    </>
  );
}
function CompanyForm() {
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const { id } = await api<{ id: number }>(
        "companies",
        "POST",
        fieldValues(e.currentTarget),
      );
      location.assign("/companies/" + id);
    } catch (err) {
      setMessage((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <details className="panel">
      <summary>Add company</summary>
      <form onSubmit={submit} className="fields">
        {[
          ["name", "Company name"],
          ["website", "Official website"],
          ["country", "Country"],
          ["career_url", "Career board URL"],
        ].map(([key, label]) => (
          <label key={key}>
            {label}
            <input
              name={key}
              required={["name", "website"].includes(key)}
              type={["website", "career_url"].includes(key) ? "url" : "text"}
            />
          </label>
        ))}
        <button disabled={busy} className="primary">
          Add company
        </button>
        {message && <p role="alert">{message}</p>}
      </form>
    </details>
  );
}
function BoardControls({ c, reload }: { c: Company; reload: () => void }) {
  const [interval, setIntervalValue] = useState(String(c.interval_minutes)),
    [message, setMessage] = useState("");
  const [career, setCareer] = useState("");
  async function control(action: string) {
    const result = await api<{ action: string }>(
      "monitoring/" + action,
      "POST",
      { company_id: c.id, interval_minutes: Number(interval) },
    );
    setMessage(
      ["scan-now", "retry"].includes(result.action)
        ? "Scan queued."
        : "Schedule saved.",
    );
    reload();
  }
  if (!useContext(OperatorContext)) return null;
  if (!c.provider)
    return (
      <div className="controls">
        {c.website && (
          <Action
            label="Find career board"
            run={async () => {
              const r = await api<{ message: string }>(
                "companies/" + c.id + "/discover",
                "POST",
              );
              setMessage(r.message);
              reload();
            }}
          />
        )}
        <label>
          Official board URL
          <input
            type="url"
            value={career}
            onChange={(e) => setCareer(e.target.value)}
          />
        </label>
        <Action
          label="Connect board"
          run={async () => {
            await api("companies/" + c.id + "/source", "POST", {
              career_url: career,
            });
            reload();
          }}
        />
        <span role="status">{message}</span>
      </div>
    );
  return (
    <div className="controls">
      <label>
        Interval (minutes)
        <input
          type="number"
          min={c.provider === "smartrecruiters" ? 60 : 15}
          max={10080}
          value={interval}
          onChange={(e) => setIntervalValue(e.target.value)}
        />
      </label>
      <Action
        label={c.enabled ? "Save interval" : "Start monitoring"}
        run={() => control("start")}
      />
      {c.enabled && (
        <>
          <Action label="Stop" run={() => control("stop")} />
          <Action label="Scan now" run={() => control("scan-now")} />
          {c.scan_status === "failed" && (
            <Action label="Retry scan" run={() => control("retry")} />
          )}
        </>
      )}
      <span role="status">{message}</span>
    </div>
  );
}
function CompanyCard({
  c,
  reload,
  monitor = false,
}: {
  c: Company;
  reload: () => void;
  monitor?: boolean;
}) {
  return (
    <article className="companycard">
      <div className="companytop">
        <span className="avatar">{c.name.slice(0, 1)}</span>
        <div>
          <Link href={"/companies/" + c.id}>
            <strong>{c.name}</strong>
          </Link>
          <small>{c.country || "Country unspecified"}</small>
        </div>
      </div>
      <div className="line">
        <span className={"state " + (c.scan_status || "")}>
          {c.provider
            ? c.enabled
              ? c.scan_status || "Scheduled"
              : "Paused"
            : c.discovery_status === "unsupported" ? "Unsupported career feed" : "No connected board"}
        </span>
        {c.provider && <small>{c.provider}</small>}
      </div>
      {monitor ? (
        <>
          <dl>
            {[
              ["Last scan", fmt(c.started_at)],
              ["Next scan", fmt(c.next_scan)],
              ["Found / new", num(c.found) + " / " + num(c.added)],
              [
                "Duration",
                c.duration_ms == null
                  ? "—"
                  : (c.duration_ms / 1000).toFixed(1) + " s",
              ],
            ].map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          {c.error && <small className="failure">{c.error}</small>}
          <BoardControls c={c} reload={reload} />
          <Link className="textlink" href={"/logs?company_id=" + c.id}>
            Scan history
          </Link>
        </>
      ) : (
        <Track c={c} reload={reload} />
      )}
    </article>
  );
}
function Track({ c, reload }: { c: Company; reload: () => void }) {
  return (
    <Action
      label={c.tracked ? "Untrack company" : "Track company"}
      run={async () => {
        await api(
          "companies/" + c.id + "/track",
          c.tracked ? "DELETE" : "POST",
        );
        reload();
      }}
    />
  );
}
function Directory({
  section,
  filters,
}: {
  section: string;
  filters: Filters;
}) {
  const operator = useContext(OperatorContext);
  const monitor = section === "monitoring",
    path = "/" + section;
  const endpoint = monitor ? "monitoring/status" : "companies";
  const resource = useData<List<Company>>(
    endpoint +
      "?" +
      arg({
        ...filters,
        ...(section === "tracked" ? { tracked: "true" } : {}),
      }),
    monitor ? 10 : 0,
  );
  return (
    <>
      <SearchBox
        path={path}
        placeholder="Search company or country"
        filters={filters}
      />
      {section === "companies" && operator && <CompanyForm />}
      <Result resource={resource}>
        {(r) => (
          <>
            {r.items.length ? (
              <div className="gridcards">
                {r.items.map((c) => (
                  <CompanyCard
                    key={c.id}
                    c={c}
                    reload={resource.reload}
                    monitor={monitor}
                  />
                ))}
              </div>
            ) : (
              <p className="empty">
                {section === "tracked"
                  ? "Track a company from the directory to see it here."
                  : "No matching companies."}
              </p>
            )}
            <Pager data={r} path={path} filters={filters} />
          </>
        )}
      </Result>
    </>
  );
}
function Details({ id }: { id: string }) {
  const resource = useData<Company>("companies/" + id, 10),
    jobs = useData<List<Job>>("jobs?company_id=" + id + "&limit=8", 20);
  return (
    <Result resource={resource}>
      {(c) => (
        <>
          <h1>{c.name}</h1>
          <div className="panel">
            <div className="line">
              {c.website && (
                <a
                  className="textlink"
                  href={c.website}
                  target="_blank"
                  rel="noreferrer"
                >
                  Company website <ExternalLink size={14} />
                </a>
              )}
              {c.career_url && (
                <a
                  className="textlink"
                  href={c.career_url}
                  target="_blank"
                  rel="noreferrer"
                >
                  Career board <ExternalLink size={14} />
                </a>
              )}
              <Track c={c} reload={resource.reload} />
            </div>
            <dl>
              {[
                ["Country", c.country],
                ["Provider", c.provider],
                ["Source identifier", c.board_id],
                ...(c.discovery_message ? [["Career site lookup", c.discovery_message]] : []),
                ["Monitoring", c.enabled ? "Enabled" : "Disabled"],
                ["Last successful scan", fmt(c.last_success)],
                ["Next scheduled scan", fmt(c.next_scan)],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v || "Unspecified"}</dd>
                </div>
              ))}
            </dl>
            <BoardControls c={c} reload={resource.reload} />
            <Link href={"/logs?company_id=" + id} className="textlink">
              View scan history
            </Link>
          </div>
          <section className="panel">
            <div className="sectionhead">
              <h2>Open roles</h2>
              <Link href={"/jobs?company_id=" + id}>View all</Link>
            </div>
            <Result resource={jobs}>
              {(r) => <JobRows items={r.items} />}
            </Result>
          </section>
        </>
      )}
    </Result>
  );
}
function JobsView({ filters }: { filters: Filters }) {
  const resource = useData<List<Job>>("jobs?" + arg(filters), 30);
  return (
    <>
      <form action="/jobs" className="panel fields">
        {filters.company_id && (
          <input type="hidden" name="company_id" value={filters.company_id} />
        )}
        {(
          [
            ["q", "Job title"],
            ["company", "Company name"],
            ["location", "Location"],
            ["country", "Country"],
            ["posted_since", "Posted since"],
          ] as const
        ).map(([k, t]) => (
          <label key={k}>
            {t}
            <input
              name={k}
              type={k === "posted_since" ? "date" : "search"}
              defaultValue={filters[k]}
            />
          </label>
        ))}
        {Object.entries({
          kind: ["Job type", "internship", "full_time", "fresher", "graduate"],
          mode: ["Work mode", "remote", "hybrid", "onsite"],
          experience: [
            "Experience",
            "student",
            "entry",
            "fresher",
            "mid",
            "unknown",
          ],
          status: ["Status", "active", "closed", "all"],
        }).map(([k, [title, ...options]]) => (
          <label key={k}>
            {title}
            <select
              name={k}
              defaultValue={filters[k] || (k === "status" ? "active" : "")}
            >
              {k !== "status" && <option value="">Any</option>}
              {options.map((o) => (
                <option key={o} value={o}>
                  {readable(o)}
                </option>
              ))}
            </select>
          </label>
        ))}
        <div className="line">
          <button className="primary">Search jobs</button>
          <Link href="/jobs">Reset</Link>
        </div>
      </form>
      <Result resource={resource}>
        {(r) => (
          <section className="panel">
            <JobRows items={r.items} />
            <Pager data={r} path="/jobs" filters={filters} />
          </section>
        )}
      </Result>
    </>
  );
}
function JobDetail({ id }: { id: string }) {
  const resource = useData<Job>("jobs/" + id);
  return (
    <Result resource={resource}>
      {(j) => (
        <>
          <h1>{j.payload.title}</h1>
          <div className="panel">
            <div className="sectionhead">
              <Link href={"/companies/" + j.company_id}>{j.company}</Link>
              <a
                className="primary"
                href={j.payload.application_url}
                target="_blank"
                rel="noreferrer"
              >
                Original posting <ExternalLink size={15} />
              </a>
            </div>
            <dl>
              {[
                ["Location", j.payload.location_text],
                ["Job type", readable(j.payload.job_type)],
                ["Posted", fmt(j.payload.posted_at)],
                ["Last discovered", fmt(j.last_seen)],
                ["Status", j.status],
                ["Source", j.provider],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v || "Unspecified"}</dd>
                </div>
              ))}
            </dl>
            <h2>Description</h2>
            <p className="description">
              {j.payload.description ||
                "The employer did not supply a description."}
            </p>
          </div>
        </>
      )}
    </Result>
  );
}
function History({ filters }: { filters: Filters }) {
  const resource = useData<List<Log>>("monitoring/logs?" + arg(filters), 10);
  return (
    <section className="panel">
      <Result resource={resource}>
        {(r) => (
          <>
            <LogTable items={r.items} />
            <Pager data={r} path="/logs" filters={filters} />
          </>
        )}
      </Result>
    </section>
  );
}
function Notifications({ filters }: { filters: Filters }) {
  const resource = useData<List<Notice>>("notifications?" + arg(filters), 15);
  return (
    <section className="panel">
      <Result resource={resource}>
        {(r) => (
          <>
            {r.items.length ? (
              r.items.map((n) => (
                <div className="row" key={n.id}>
                  <Link href={"/jobs/" + n.job_id}>
                    <strong>{n.title}</strong>
                    <small>
                      {n.company} · {fmt(n.created_at)}
                    </small>
                  </Link>
                  {!n.read_at && (
                    <Action
                      label="Mark read"
                      run={async () => {
                        await api("notifications/" + n.id + "/read", "POST");
                        resource.reload();
                      }}
                    />
                  )}
                </div>
              ))
            ) : (
              <p className="empty">
                New openings at companies you track will appear here.
              </p>
            )}
            <Pager data={r} path="/notifications" filters={filters} />
          </>
        )}
      </Result>
    </section>
  );
}
function Settings() {
  const resource = useData<Profile>("settings");
  const [token, setToken] = useState("");
  return (
    <section className="panel">
      <Result resource={resource}>
        {(p) => (
          <>
            <h2>{p.name}</h2>
            <p>{p.operator ? "Workspace operator" : "Workspace member"}</p>
            <div className="row">
              <span>
                New-job notifications ·{" "}
                {p.notifications_enabled ? "Enabled" : "Disabled"}
              </span>
              <Action
                label={
                  p.notifications_enabled
                    ? "Disable notifications"
                    : "Enable notifications"
                }
                run={async () => {
                  await api("settings", "PATCH", {
                    notifications_enabled: !p.notifications_enabled,
                  });
                  resource.reload();
                }}
              />
            </div>
          </>
        )}
      </Result>
      <div className="controls">
        <label>
          Profile token
          <input
            type="password"
            value={token}
            autoComplete="off"
            onChange={(e) => setToken(e.target.value)}
          />
        </label>
        <Action
          label="Switch profile"
          run={async () => {
            await api("session", "POST", { token });
            setToken("");
            resource.reload();
          }}
        />
        <Action
          label="Clear profile token"
          run={async () => {
            await api("session", "DELETE");
            resource.reload();
          }}
        />
      </div>
    </section>
  );
}
export function Workspace({
  section,
  id,
  filters = {},
}: {
  section: string;
  id?: string;
  filters?: Filters;
}) {
  const profile = useData<Profile>(["companies","monitoring","tracked"].includes(section)?"settings":null);
  return (
    <OperatorContext.Provider value={profile.data?.operator===true}>
      {id ? (
        <Link className="back" href={"/" + section}>
          ← {heading[section]}
        </Link>
      ) : (
        <header className="pagehead">
          <h1>{heading[section]}</h1>
        </header>
      )}
      {section === "dashboard" ? (
        <Overview />
      ) : section === "jobs" ? (
        id ? (
          <JobDetail id={id} />
        ) : (
          <JobsView filters={filters} />
        )
      ) : section === "companies" && id ? (
        <Details id={id} />
      ) : ["companies", "tracked", "monitoring"].includes(section) ? (
        <Directory section={section} filters={filters} />
      ) : section === "logs" ? (
        <History filters={filters} />
      ) : section === "notifications" ? (
        <Notifications filters={filters} />
      ) : (
        <Settings />
      )}
    </OperatorContext.Provider>
  );
}
