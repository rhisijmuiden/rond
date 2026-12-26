import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync, readFileSync, rmSync } from "node:fs";
import { arch, release as osRelease, uptime } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { FastifyInstance } from "fastify";
import * as z from "zod";
import { sha256File } from "./backup/manifest.js";
import type { PlatformContext } from "./context.js";
import { HttpError, saveRoute } from "./context.js";
import { checksumFor, githubSource, latestRelease, ReleaseError, type ReleaseInfo, type ReleaseSource } from "./releases.js";
import { hasRole } from "./roles.js";
import { compareVersions } from "./semver.js";

export type Channel = "production" | "test";

/** What an admin can change. The repository is not in here: it only comes from ROND_UPDATE_REPOSITORY. */
const updateSettingsSchema = z.object({
  channel: z.enum(["production", "test"]),
  autoCheck: z.boolean().default(true),
});
export type UpdateSettings = z.infer<typeof updateSettingsSchema> & { repository: string };

export interface UpdateCheck {
  current: string;
  channel: Channel;
  latest: string | null;
  available: boolean;
  /** True when the latest version on the selected channel is older (e.g. after switching test -> production). */
  isDowngrade: boolean;
  releaseName?: string;
  releaseNotes?: string;
  releaseUrl?: string;
  publishedAt?: string;
  canApply: boolean;
  reason?: string;
  checkedAt: string;
}

/** How the last installation went; survives the restart that belongs to it. */
export interface UpdateState {
  status: "installing" | "installed" | "failed";
  from?: string;
  to?: string;
  error?: string;
  at: string;
}
const STATE_KEY = "update.state";

const isTestBuild = (version: string) => /-test\./.test(version);

export const assetName = (appId: string, version: string, arch: string) =>
  `${appId}_${version.replace(/^v/, "").replace(/[-~]/g, ".")}_${arch}.deb`;

const debArch = () => ({ x64: "amd64", arm64: "arm64" })[arch()] ?? arch();

/** Installing restarts this service. Still here after this long: it failed. */
const INSTALL_LIMIT_MS = 8 * 60_000;

export class UpdateService {
  private lastCheck: UpdateCheck | null = null;
  private applying = false;
  constructor(
    private ctx: PlatformContext,
    private source: ReleaseSource = githubSource(ctx.config.updateRepository, { userAgent: ctx.config.app.id }),
    /** Command that installs a package file (replaced in tests). */
    private installer: [string, ...string[]] = ["sudo", "-n", `/usr/lib/${ctx.config.app.id}/apply-update`],
    private installLimitMs = INSTALL_LIMIT_MS,
  ) {}

  getSettings(): UpdateSettings {
    // Until someone picks a channel, a test build follows the test channel.
    const channel: Channel = isTestBuild(this.ctx.config.version) ? "test" : "production";
    const stored = updateSettingsSchema.parse({ channel, ...this.ctx.settings.get<object>("update", {}) });
    return { ...stored, repository: this.ctx.config.updateRepository };
  }
  /** A field that is not there stays as it is. */
  saveSettings(input: unknown) {
    this.ctx.settings.set("update", updateSettingsSchema.parse({ ...this.getSettings(), ...(input as object) }));
    this.lastCheck = null;
  }

  /**
   * Release asset name for a version. The Debian version uses "~" (0.2.0~test.5), but GitHub rewrites "~" in
   * asset names to ".", so packages are published as <app>_0.2.0.test.5_<arch>.deb.
   */
  assetPattern(version: string) {
    return assetName(this.ctx.config.app.id, version, debArch());
  }

  /** Newest release on the channel with a package for this app and architecture. */
  private async findLatest(channel: Channel): Promise<ReleaseInfo | null> {
    try {
      return latestRelease(await this.source.list(), channel, (tag) => this.assetPattern(tag));
    } catch (e) {
      if (e instanceof ReleaseError) throw new HttpError(e.status, e.code, e.message);
      throw new HttpError(502, "update_check_failed", (e as Error).message);
    }
  }

  async check(): Promise<UpdateCheck> {
    return (await this.checkLatest()).check;
  }

  private async checkLatest(): Promise<{ check: UpdateCheck; release: ReleaseInfo | null }> {
    const { channel } = this.getSettings();
    const current = this.ctx.config.version;
    const latest = await this.findLatest(channel);
    const latestVersion = latest?.tag.replace(/^v/, "") ?? null;
    const cmp = latestVersion ? compareVersions(latestVersion, current) : 0;
    // Switching from test to production may require installing an older production build.
    const isDowngrade = !!latestVersion && cmp < 0 && channel === "production" && isTestBuild(current);
    const check: UpdateCheck = {
      current,
      channel,
      latest: latestVersion,
      available: !!latestVersion && (cmp > 0 || isDowngrade),
      isDowngrade,
      releaseName: latest?.name,
      releaseNotes: latest?.body,
      releaseUrl: latest?.url,
      publishedAt: latest?.publishedAt,
      canApply: this.ctx.config.packaged,
      reason: this.ctx.config.packaged ? undefined : "development_build",
      checkedAt: new Date().toISOString(),
    };
    this.lastCheck = check;
    return { check, release: latest };
  }

  status() {
    return { applying: this.applying, lastCheck: this.lastCheck, state: this.ctx.settings.get<UpdateState | null>(STATE_KEY, null) };
  }

  async apply() {
    if (!this.ctx.config.packaged) throw new HttpError(400, "development_build", "Updates can only be applied to an installed package");
    if (this.applying) throw new HttpError(409, "update_in_progress");
    this.applying = true;
    try {
      const { check, release } = await this.checkLatest();
      if (!check.available || !check.latest || !release) throw new HttpError(400, "no_update_available");
      const asset = this.assetPattern(release.tag);
      const dir = join(this.ctx.config.dataDir, "updates");
      mkdirSync(dir, { recursive: true });
      const file = join(dir, asset);

      // Verify against SHA256SUMS published with the release. The root helper checks this again by itself.
      if (!release.assets.some((a) => a.name === "SHA256SUMS")) throw this.damaged();
      const expected = checksumFor(await (await this.source.download(release.tag, "SHA256SUMS")).text(), asset);
      const res = await this.source.download(release.tag, asset);
      await pipeline(Readable.fromWeb(res.body as never), createWriteStream(file));
      if (!expected || expected !== (await sha256File(file))) throw this.damaged();

      this.setState({ status: "installing", from: check.current, to: check.latest });
      this.runHelper(file);
      return { started: true, from: check.current, to: check.latest };
    } catch (err) {
      this.applying = false;
      if (!(err instanceof HttpError)) this.failed((err as Error).message);
      throw err;
    }
  }

  private setState(state: Omit<UpdateState, "at">) {
    this.ctx.settings.set(STATE_KEY, { ...state, at: new Date().toISOString() });
  }

  /** `error`: a code of the page (`errors`), or what the system said. */
  private failed(error: string) {
    this.applying = false;
    this.setState({ status: "failed", from: this.ctx.config.version, error });
  }
  private damaged() {
    this.ctx.log.error("the package does not match the SHA256SUMS of its release");
    this.failed("update_damaged");
    return new HttpError(502, "update_damaged");
  }

  /** Call on start: did the installation before this restart work? Also removes the packages it downloaded. */
  finish() {
    rmSync(join(this.ctx.config.dataDir, "updates"), { recursive: true, force: true });
    const { version } = this.ctx.config;
    const { state } = this.status();
    if (!state || state.status === "installed") return;
    // After a failure somebody can have installed a version by hand.
    if (state.from && state.from !== version) this.setState({ status: "installed", to: version });
    else if (state.status === "installing") this.setState({ status: "failed", from: version, to: state.to, error: "update_unfinished" });
  }

  /**
   * The helper (installed by the package, allowed via sudoers) checks the file as root and then runs apt in a transient
   * systemd unit, which survives the restart of this service. It exits right after that, so a refusal shows up here.
   */
  private runHelper(file: string) {
    const [command, ...args] = this.installer;
    const child = spawn(command, [...args, file], { detached: true, stdio: ["ignore", "ignore", "pipe"] });
    let output = "";
    child.stderr.on("data", (d: Buffer) => (output = `${output}${d}`.slice(-2000)));
    child.on("error", (err) => this.failed(err.message));
    child.on("close", (code) => {
      if (code === 0) {
        setTimeout(() => this.failed("update_unfinished"), this.installLimitMs).unref();
        return;
      }
      this.ctx.log.error({ code, output }, "update helper failed");
      this.failed(output.trim() || `Update helper stopped with code ${code}`);
    });
  }

  /** What everybody who is signed in may see. */
  basicInfo() {
    return { app: this.ctx.config.app, version: this.ctx.config.version, channel: this.getSettings().channel };
  }

  systemInfo() {
    let os = "";
    try {
      os = /PRETTY_NAME="([^"]+)"/.exec(readFileSync("/etc/os-release", "utf8"))?.[1] ?? "";
    } catch {
      /* not linux */
    }
    return {
      ...this.basicInfo(),
      packaged: this.ctx.config.packaged,
      hostname: this.ctx.config.hostname,
      os: os || `${process.platform} ${osRelease()}`,
      node: process.version,
      arch: arch(),
      uptimeSeconds: Math.round(process.uptime()),
      systemUptimeSeconds: Math.round(uptime()),
      license: "MIT",
    };
  }
}

export function registerUpdate(app: FastifyInstance, ctx: PlatformContext, updates: UpdateService) {
  app.get("/api/system/health", async () => ({ ok: true, version: ctx.config.version }));
  app.get("/api/system/info", async (req) => (hasRole(req.user, "admin") ? updates.systemInfo() : updates.basicInfo()));
  app.get("/api/system/update", async () => ({ settings: updates.getSettings(), ...updates.status() }));
  saveRoute(app, "/api/system/update/settings", async (req) => {
    updates.saveSettings(req.body);
    return updates.getSettings();
  });
  app.post("/api/system/update/check", async () => updates.check());
  app.post("/api/system/update/apply", async () => updates.apply());

  updates.finish();
  const timer = setInterval(() => {
    if (updates.getSettings().autoCheck) updates.check().catch(() => undefined);
  }, 6 * 60 * 60 * 1000);
  timer.unref();
}
