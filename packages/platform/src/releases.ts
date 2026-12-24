/** Releases of this app, read from the public GitHub repository (no token). */
import { compareVersions } from "./semver.js";

export interface ReleaseAsset {
  name: string;
  size: number;
}
export interface ReleaseInfo {
  tag: string;
  name: string;
  body: string;
  draft: boolean;
  prerelease: boolean;
  publishedAt: string;
  url: string;
  assets: ReleaseAsset[];
}

export interface ReleaseSource {
  list(): Promise<ReleaseInfo[]>;
  /** Download one asset of a release. Throws when it is not there. */
  download(tag: string, asset: string): Promise<Response>;
}

/** Error with a code and status that callers pass on (update_check_failed, download_failed, not_found). */
export class ReleaseError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 502,
  ) {
    super(message);
  }
}

interface GhRelease {
  tag_name: string;
  name: string | null;
  body: string | null;
  draft: boolean;
  prerelease: boolean;
  published_at: string;
  html_url: string;
  assets: { name: string; size: number }[];
}

/** Checks an "owner/name" repository; the value ends up in URLs. */
export function validRepository(v: string) {
  const m = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/([\w.-]{1,100})$/.exec(v);
  return !!m && m[1] !== "." && m[1] !== "..";
}

export function githubSource(repository: string, opts: { userAgent: string; fetchImpl?: typeof fetch }): ReleaseSource {
  const f = opts.fetchImpl ?? fetch;
  return {
    async list() {
      const res = await f(`https://api.github.com/repos/${repository}/releases?per_page=50`, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": opts.userAgent, "X-GitHub-Api-Version": "2022-11-28" },
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new ReleaseError("update_check_failed", `GitHub responded ${res.status}`);
      return ((await res.json()) as GhRelease[]).map((r) => ({
        tag: r.tag_name,
        name: r.name ?? r.tag_name,
        body: r.body ?? "",
        draft: r.draft,
        prerelease: r.prerelease,
        publishedAt: r.published_at,
        url: r.html_url,
        assets: r.assets.map((a) => ({ name: a.name, size: a.size })),
      }));
    },
    async download(tag, asset) {
      const res = await f(`https://github.com/${repository}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(asset)}`, {
        headers: { "User-Agent": opts.userAgent },
        signal: AbortSignal.timeout(15 * 60_000),
      });
      if (res.status === 404) throw new ReleaseError("not_found", `${tag}/${asset} not found`, 404);
      if (!res.ok || !res.body) throw new ReleaseError("download_failed", `Download failed: ${res.status}`);
      return res;
    },
  };
}

/** Newest usable release on a channel that has the asset `assetFor(tag)`. */
export function latestRelease(releases: ReleaseInfo[], channel: "production" | "test", assetFor: (tag: string) => string) {
  return (
    releases
      .filter((r) => !r.draft && (channel === "test" || !r.prerelease))
      .filter((r) => r.assets.some((a) => a.name === assetFor(r.tag)))
      .sort((a, b) => compareVersions(b.tag, a.tag))[0] ?? null
  );
}

/** Expected checksum of `asset` from a SHA256SUMS file. */
export function checksumFor(sums: string, asset: string) {
  for (const line of sums.split("\n")) {
    const m = /^([0-9a-f]{64})\s+\*?(.+?)\s*$/i.exec(line.trim());
    if (m && m[2] === asset) return m[1]!.toLowerCase();
  }
  return undefined;
}
