import { get } from "./api.ts";
import type { UpdateInfo } from "./session.ts";

const LIMIT_MS = 10 * 60_000;

/** While the server still fetches the package, `state` is the one of the update before this one. */
export const isInstalling = ({ applying, state }: Pick<UpdateInfo, "applying" | "state">) => applying || state?.status === "installing";

/**
 * Follows an installation. "restarted": the server answers with another version than `version`. When nothing is going on
 * any more and it is still the same one, this gives what the server says about it. null: it takes too long.
 */
export async function untilInstalled(version: string, askEveryMs = 3_000): Promise<"restarted" | UpdateInfo | null> {
  for (const started = Date.now(); Date.now() - started < LIMIT_MS; ) {
    await new Promise((done) => setTimeout(done, askEveryMs));
    // In this order: the version of the old server next to "nothing is going on" of the new one would look like a failure.
    const now = await get<UpdateInfo>("/api/system/update").catch(() => null);
    const health = await get<{ version: string }>("/api/system/health").catch(() => null);
    if (!health) continue; // restarting
    if (health.version !== version) return "restarted";
    if (now && !isInstalling(now)) return now;
  }
  return null;
}
