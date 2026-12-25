import { ApiError, get, post } from "./api.ts";

interface Progress {
  running: boolean;
  /** Why the last restore failed. */
  restoreError: { error: string; message?: string } | null;
}

/** A proxy answers with a page of its own when it is tired of waiting, and a lost connection has no answer at all. */
const isFromRond = (e: unknown) => e instanceof ApiError && typeof (e.body as { error?: unknown } | null)?.error === "string";

/**
 * Restores a backup and waits until Rond is back with it. Unpacking a large one can take longer than a proxy waits for an
 * answer, so after the question Rond is asked how it is going. When this throws nothing has changed.
 */
export async function restoreBackup(targetId: number, backupId: string, askEveryMs = 3_000) {
  await post("/api/backup/restore", { targetId, backupId }).catch((e: unknown) => {
    if (isFromRond(e)) throw e;
  });
  for (;;) {
    await new Promise((done) => setTimeout(done, askEveryMs));
    let progress: Progress;
    try {
      progress = await get<Progress>("/api/backup/runs");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return; // it is back: a restore signs everybody out
      continue; // away, or still behind that proxy
    }
    const { running, restoreError } = progress;
    if (restoreError) throw new ApiError(0, restoreError.error, restoreError.message ?? restoreError.error, restoreError);
    // Still signed in and nothing busy: Rond never got the question, or it stopped halfway.
    if (!running) throw new ApiError(0, "restore_stopped", "restore_stopped");
  }
}
