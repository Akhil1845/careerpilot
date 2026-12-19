"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type ApiError = { error: string; details?: string[]; retryAfter?: number; [key: string]: unknown };

export async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
      credentials: "same-origin",
      cache: "no-store",
      signal: init?.signal ?? AbortSignal.timeout(30_000),
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "TimeoutError") {
      throw new Error("The request timed out. Please try again.");
    }
    throw e;
  }
  const text = await res.text();
  let payload: unknown = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  if (!res.ok) {
    const err = (payload ?? {}) as ApiError;
    const message = err.error || `Request failed with status ${res.status}`;
    const error = new Error(message) as Error & ApiError;
    Object.assign(error, err);
    throw error;
  }
  return payload as T;
}

export const api = {
  get: <T,>(url: string) => apiRequest<T>(url),
  post: <T,>(url: string, body?: unknown) => apiRequest<T>(url, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) }),
  put: <T,>(url: string, body?: unknown) => apiRequest<T>(url, { method: "PUT", body: JSON.stringify(body ?? {}) }),
  patch: <T,>(url: string, body?: unknown) => apiRequest<T>(url, { method: "PATCH", body: JSON.stringify(body ?? {}) }),
  del: <T,>(url: string) => apiRequest<T>(url, { method: "DELETE" }),
  upload: async <T,>(url: string, form: FormData): Promise<T> => {
    let res: Response;
    try {
      res = await fetch(url, { method: "POST", body: form, credentials: "same-origin", signal: AbortSignal.timeout(60_000) });
    } catch (e) {
      if (e instanceof DOMException && e.name === "TimeoutError") {
        throw new Error("Upload timed out. Please try a smaller file or try again.");
      }
      throw e;
    }
    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      const error = new Error((payload as ApiError)?.error ?? `Upload failed (${res.status})`) as Error & ApiError;
      Object.assign(error, payload ?? {});
      throw error;
    }
    return payload as T;
  },
};

export function useApi<T>(url: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const mounted = useRef(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const depSig = JSON.stringify(deps);
  const requestKey = url ? `${url}::${tick}::${depSig}` : null;

  useEffect(() => {
    if (!url || !requestKey) return;
    let cancelled = false;
    api
      .get<T>(url)
      .then((d) => {
        if (!cancelled && mounted.current) {
          setData(d);
          setError(null);
        }
      })
      .catch((e: ApiError) => {
        if (!cancelled && mounted.current) setError(e);
      })
      .finally(() => {
        if (!cancelled && mounted.current) setLoadedKey(requestKey);
      });
    return () => {
      cancelled = true;
    };
  }, [url, requestKey]);

  const loading = Boolean(requestKey && loadedKey !== requestKey);
  const refetch = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, refetch, setData };
}

export function fmtDate(value: string | Date | null | undefined, withTime = false): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}) });
}

export function fmtRelative(value: string | Date | null | undefined): string {
  if (!value) return "never";
  const d = typeof value === "string" ? new Date(value) : value;
  const diff = Date.now() - d.getTime();
  if (Number.isNaN(diff)) return "never";
  const mins = Math.round(diff / 60000);
  if (Math.abs(mins) < 1) return "just now";
  if (Math.abs(mins) < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (Math.abs(hours) < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 30) return `${days}d ago`;
  return fmtDate(d);
}

export function daysUntil(value: string | Date | null | undefined): number | null {
  if (!value) return null;
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return null;
  return Math.ceil((d.getTime() - Date.now()) / 86400000);
}

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

export const STATUS_LABELS: Record<string, string> = {
  saved: "Saved",
  preparing: "Preparing",
  applied: "Applied",
  assessment: "Assessment",
  interview: "Interview",
  selected: "Selected",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

export const VERIFICATION_LABELS: Record<string, string> = {
  discovered: "Discovered",
  pending_verification: "Pending verification",
  verified: "Verified by checks",
  suspicious: "Suspicious",
  expired: "Expired",
  rejected: "Rejected",
};

export const ELIGIBILITY_LABELS: Record<string, string> = {
  eligible: "Eligible",
  likely_eligible: "Likely eligible",
  not_eligible: "Not eligible",
  unknown: "Needs review",
};
