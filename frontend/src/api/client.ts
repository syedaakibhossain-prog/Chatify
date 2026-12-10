type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

interface RequestOption{
  method?: HttpMethod;
  body?: unknown;
  signal?: AbortSignal;
}

export class ApiError extends Error{
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "ApiError";
  }
}

const API_BASE = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");

/**
 * Join base URL + path into a well-formed URL.
 * Guarantees a single slash between the two parts.
 */
function buildUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${API_BASE}${normalizedPath}`;
}

const NO_REFRESH_PATHS = [
  "/auth/refresh",
  "/auth/login",
  "/auth/register",
  "/auth/logout",
];

function shouldSkipRefresh(path: string): boolean {
  return NO_REFRESH_PATHS.some((p) => path.includes(p));
}

//session refresh
let refreshing: Promise<boolean> | null = null;
export let onSessionExpired: () => void = () => { };
export const setSessionExpiredHandler = (fn:() => void) => {onSessionExpired = fn}

function refreshSession(): Promise<boolean>{
  refreshing ??= fetch(buildUrl("api/v1/auth/refresh"), { method: "POST", credentials: "include" })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => { refreshing = null; });
  return refreshing;
}

async function request<T>(path: string, opts: RequestOption = {} , retried=false): Promise<T> {

  const url = buildUrl(path);
  const isFormData = typeof FormData !== "undefined" && opts.body instanceof FormData;

  const res = await fetch(url, {
    method: opts.method ?? "GET",
    headers: opts.body && !isFormData ? { "Content-Type": "application/json" } : undefined,
    body: opts.body ? (isFormData ? (opts.body as FormData) : JSON.stringify(opts.body)) : undefined,
    credentials: "include",
    signal: opts.signal,
  });

  if (res.status === 401 && !shouldSkipRefresh(path)) {
    if (!retried) {
      if (await refreshSession()) return request<T>(path, opts, true);
    }
    onSessionExpired();
  }

  if (res.status === 204) return undefined as T;

  const text = await res.text();

  // Safely parse — non-JSON bodies (HTML error pages, plain text) must not
  // throw a raw SyntaxError; surface them as a proper ApiError instead.
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // Body is not valid JSON (e.g. uvicorn HTML 500, reverse-proxy page).
    throw new ApiError(res.status, `HTTP ${res.status}`);
  }

  if (!res.ok) {
    const rec = data as Record<string, unknown> | null;
    const detail = (rec && String(rec.detail ?? rec.message ?? "")) || `HTTP ${res.status}`;
    throw new ApiError(res.status, detail);
  }

  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: "POST", body }),
  put: <T>(path: string, body?: unknown) => request<T>(path, { method: "PUT", body }),
  patch: <T>(path: string, body?: unknown) => request<T>(path, { method: "PATCH", body }),
  delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
};
