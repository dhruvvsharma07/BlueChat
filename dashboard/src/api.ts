import { useCallback, useEffect, useRef, useState } from "react";

const TOKEN_KEY = "bluechat_admin_token";
const BASE_KEY = "bluechat_admin_base";

function defaultBase(): string {
  const env = (import.meta as any).env?.VITE_API_URL as string | undefined;
  if (env) return env;
  // Vite dev server (5174) talks to the API on 8000; when served by the API itself, use the same origin.
  if (location.port === "5174" || location.protocol === "file:") return `http://${location.hostname || "localhost"}:8000`;
  return location.origin;
}

export const getBase = () => localStorage.getItem(BASE_KEY) || defaultBase();
export const setBase = (u: string) => localStorage.setItem(BASE_KEY, u.replace(/\/+$/, ""));
export const getToken = () => sessionStorage.getItem(TOKEN_KEY);
export const setToken = (t: string | null) => (t ? sessionStorage.setItem(TOKEN_KEY, t) : sessionStorage.removeItem(TOKEN_KEY));

export class ApiError extends Error { constructor(public status: number, m: string) { super(m); } }

export async function call<T = any>(path: string, body?: unknown, method?: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(getBase() + path, {
      method: method ?? (body !== undefined ? "POST" : "GET"),
      headers: { "Content-Type": "application/json", ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch { throw new ApiError(0, "Cannot reach the server"); }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401) { setToken(null); window.dispatchEvent(new Event("bluechat-signout")); }
    const d = data?.detail;
    throw new ApiError(res.status, typeof d === "string" ? d : "Something went wrong");
  }
  return data as T;
}

/** Loads a path and refreshes it every few seconds, so the screen stays current without reloading. */
export function useLoad<T>(path: string, everyMs = 5000) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const alive = useRef(true);
  const load = useCallback(async () => {
    try { const d = await call<T>(path); if (alive.current) { setData(d); setError(""); } }
    catch (e: any) { if (alive.current) setError(e.message); }
  }, [path]);
  useEffect(() => {
    alive.current = true; setData(undefined); void load();
    const t = everyMs ? setInterval(load, everyMs) : undefined;
    return () => { alive.current = false; if (t) clearInterval(t); };
  }, [load, everyMs]);
  return { data, error, reload: load };
}
