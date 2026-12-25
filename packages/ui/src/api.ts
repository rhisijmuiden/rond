export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly body: unknown;
  constructor(status: number, code: string, message: string, body?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

/** What the server said, or an ApiError. A proxy in between may answer with a page instead of JSON. */
function read<T>(url: string, status: number, statusText: string, text: string): T {
  if (status >= 200 && status < 300) return (text ? JSON.parse(text) : null) as T;
  if (status === 401 && !url.startsWith("/api/auth/")) window.dispatchEvent(new Event("rond:unauthorized"));
  let data: { error?: string; message?: string } | null = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* not from our server */
  }
  throw new ApiError(status, data?.error ?? (status === 413 ? "too_large" : "error"), data?.message ?? data?.error ?? statusText, data);
}

export async function api<T = unknown>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: "same-origin",
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return read<T>(url, res.status, res.statusText, await res.text());
}

export const get = <T>(url: string) => api<T>("GET", url);
export const post = <T>(url: string, body?: unknown) => api<T>("POST", url, body ?? {});
export const put = <T>(url: string, body?: unknown) => api<T>("PUT", url, body);
export const patch = <T>(url: string, body: unknown) => api<T>("PATCH", url, body);
export const del = <T>(url: string) => api<T>("DELETE", url);

/** Sends a file as it is and tells how far it is (0 to 1). fetch cannot do that, so this is the older XMLHttpRequest. */
export function upload<T>(url: string, file: Blob, onProgress: (part: number) => void, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted(); // whoever changed their mind before it started
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("Content-Type", file.type);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      try {
        resolve(read<T>(url, xhr.status, xhr.statusText, xhr.responseText));
      } catch (e) {
        reject(e);
      }
    };
    xhr.onerror = () => reject(new TypeError("The connection was lost"));
    xhr.onabort = () => reject(new DOMException("Stopped", "AbortError"));
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}

export function formatBytes(n?: number | null) {
  if (n == null) return "–";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(i === 0 ? 0 : 1)} ${u[i]}`;
}
