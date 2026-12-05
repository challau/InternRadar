"use client";
import { useCallback, useEffect, useState } from "react";

export type Company = {
  id: number;
  name: string;
  country: string | null;
  website: string | null;
  career_url: string | null;
  provider: string | null;
  board_id: string | null;
  enabled: boolean;
  tracked: boolean;
  interval_minutes: number;
  next_scan: string | null;
  last_success: string | null;
  scan_status: string | null;
  started_at: string | null;
  duration_ms: number | null;
  found: number | null;
  added: number | null;
  updated: number | null;
  closed: number | null;
  error: string | null;
  discovery_status: string | null;
  discovery_message: string | null;
  india_watchlist: boolean;
};
export type Job = {
  id: number;
  company_id: number;
  company: string;
  provider: string;
  status: string;
  first_seen: string;
  last_seen: string;
  payload: {
    title: string;
    description: string | null;
    job_type: string;
    employment_type: string | null;
    location_text: string | null;
    country: string | null;
    work_mode: string | null;
    experience_level: string;
    posted_at: string | null;
    application_url: string;
  };
};
export type Log = {
  id: number;
  company: string;
  company_id: number;
  provider: string;
  status: string;
  started_at: string;
  duration_ms: number | null;
  found: number | null;
  added: number | null;
  updated: number | null;
  closed: number | null;
  error: string | null;
};
export type Notice = {
  id: number;
  job_id: number;
  title: string;
  company: string;
  created_at: string;
  read_at: string | null;
};
export type Profile = {
  id: number;
  name: string;
  operator: boolean;
  notifications_enabled: boolean;
};
export type Summary = {
  tracked: number;
  discovered: number;
  active: number;
  new: number;
  successful: number;
  failed: number;
  last_success: string | null;
  next_scan: string | null;
};
export type List<T> = {
  items: T[];
  total: number;
  page: number;
  limit: number;
};
export const fmt = (v: string | null) =>
  v
    ? new Date(v).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";
export const readable = (v: string | null) =>
  v?.replaceAll("_", " ") || "Unspecified";
export async function api<T>(
  path: string,
  method = "GET",
  data?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch("/api/" + path, {
    method,
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal,
  });
  if (!res.ok) {
    const error = await res.json().catch(() => ({}));
    throw Error(
      typeof error.detail === "string"
        ? error.detail
        : Array.isArray(error.detail)
          ? error.detail.map((x: { msg: string }) => x.msg).join(", ")
          : "Request failed (" + res.status + ")",
    );
  }
  return res.status === 204 ? (undefined as T) : res.json();
}
export function useData<T>(path: string | null, seconds = 0) {
  const [rev, setRev] = useState(0);
  const [state, setState] = useState<{
    path: string | null;
    data?: T;
    error?: string;
  }>({ path: null });
  const reload = useCallback(() => setRev((n) => n + 1), []);
  useEffect(() => {
    if (!path) return;
    const abort = new AbortController();
    let busy = false;
    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        const data = await api<T>(path, "GET", undefined, abort.signal);
        if (!abort.signal.aborted) setState({ path, data });
      } catch (e) {
        if (!abort.signal.aborted)
          setState((prev) => ({
            path,
            data: prev.path === path ? prev.data : undefined,
            error: (e as Error).message,
          }));
      } finally {
        busy = false;
      }
    };
    void load();
    const timer = seconds
      ? setInterval(() => {
          if (document.visibilityState === "visible") void load();
        }, seconds * 1000)
      : undefined;
    return () => {
      abort.abort();
      clearInterval(timer);
    };
  }, [path, seconds, rev]);
  return { ...(state.path === path ? state : {}), reload };
}
