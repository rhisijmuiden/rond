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

let onScreen: number | undefined;
/** Who is on the screen. That goes along with every call, and the server refuses it when somebody else is in by now. */
export const showsPerson = (userId?: number) => void (onScreen = userId);
/** For work that waits for its turn: somebody else can be on the screen by then. */
export const personShown = () => onScreen;
const sender = (): Record<string, string> => (onScreen === undefined ? {} : { "X-Rond-User": String(onScreen) });

declare const __ROND_VERSION__: string | undefined;
/** The version that this page came with. Only a release has one (apps/rond/vite.config.ts). */
const ours = typeof __ROND_VERSION__ === "string" ? __ROND_VERSION__ : null;
/** The version that the server says it is. */
let theirs = ours;
/** Rond was updated while this page stayed open. */
export const isOld = () => theirs !== ours;

/** How many changes have no answer yet. */
let changes = 0;
export const isChanging = () => changes > 0;

/** What the server said, or an ApiError. A proxy in between may answer with a page instead of JSON. */
function read<T>(url: string, status: number, statusText: string, text: string): T {
  if (status >= 200 && status < 300) return (text ? JSON.parse(text) : null) as T;
  let data: { error?: string; message?: string } | null = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* not from our server */
  }
  let code = data?.error ?? (status === 413 ? "too_large" : "error");
  // Our own codes are in small letters. Without one, this is a proxy in front of a server that starts again, or a server that stops.
  if (status >= 502 && status <= 504 && !(data?.error && /^[a-z_]+$/.test(data.error))) code = "offline";
  if (status === 401 && (!url.startsWith("/api/auth/") || code === "other_person")) window.dispatchEvent(new Event("rond:unauthorized"));
  throw new ApiError(status, code, data?.message ?? data?.error ?? statusText, data);
}

export async function api<T = unknown>(method: string, url: string, body?: unknown): Promise<T> {
  const change = method === "GET" ? 0 : 1;
  const me = onScreen;
  changes += change;
  try {
    const res = await fetch(url, {
      method,
      credentials: "same-origin",
      headers: { ...sender(), ...(body !== undefined && { "Content-Type": "application/json" }) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const version = res.headers.get("X-Rond-Version"); // a proxy that answers by itself has none
    if (ours && version) theirs = version;
    const text = await res.text();
    // What the one before was allowed to see is not for who came after. Signing in itself is where that changes.
    if (me !== undefined && onScreen !== me && !url.startsWith("/api/auth/")) throw new DOMException("Somebody else is here now", "AbortError");
    return read<T>(url, res.status, res.statusText, text);
  } finally {
    changes -= change;
  }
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
    for (const [name, value] of Object.entries({ ...sender(), "Content-Type": file.type })) xhr.setRequestHeader(name, value);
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
