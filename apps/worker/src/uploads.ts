import type { PrismaClient } from "@pd/db";
import { LocalArtifactStore, type ArtifactStore, type StoredUpload } from "@pd/storage";
import type { Logger } from "@pd/shared/logger";

/**
 * Retention of uploaded archives. The archive of a completed ZIP analysis is kept so
 * the code engine (Phase 8) can rebuild the analysed source, and only until the
 * analysis is deleted: deleting an analysis, repository or user removes database
 * rows by cascade, which cannot remove files, so this sweep deletes every archive
 * that no queued, running or completed analysis refers to any more. Failed uploads
 * remain quarantined for a 24-hour retry window, then expire.
 */

/** Archives younger than this are left alone: the web tier writes the file just before it creates the repository row. */
export const UPLOAD_GRACE_MS = 60 * 60 * 1000;
export const UPLOAD_SWEEP_INTERVAL_MS = 60 * 60 * 1000;
export const FAILED_UPLOAD_RETENTION_MS = 24 * 60 * 60 * 1000;

export interface SweepResult {
  kept: number;
  deleted: number;
}

export async function sweepOrphanedUploads(
  prisma: Pick<PrismaClient, "repository">,
  storageOrWorkspace: ArtifactStore | string,
  opts: { now?: number; graceMs?: number } = {},
): Promise<SweepResult> {
  const storage = typeof storageOrWorkspace === "string" ? new LocalArtifactStore(storageOrWorkspace) : storageOrWorkspace;
  const objects = await storage.listUploads();
  const now = opts.now ?? Date.now();
  const graceMs = opts.graceMs ?? UPLOAD_GRACE_MS;
  const candidates: StoredUpload[] = objects.filter((object) => now - object.lastModifiedMs >= graceMs);
  const retryable = candidates.filter((object) => now - object.lastModifiedMs < FAILED_UPLOAD_RETENTION_MS);
  if (!candidates.length) return { kept: 0, deleted: 0 };

  const inUse = new Set<string>();
  for (let i = 0; i < candidates.length; i += 500) {
    const repos = await prisma.repository.findMany({
      where: { uploadKey: { in: candidates.slice(i, i + 500).map((object) => object.key) }, analyses: { some: { status: { in: ["QUEUED", "RUNNING", "COMPLETED"] } } } },
      select: { uploadKey: true },
    });
    for (const r of repos) if (r.uploadKey) inUse.add(r.uploadKey);
  }
  for (let i = 0; i < retryable.length; i += 500) {
    const repos = await prisma.repository.findMany({
      where: { uploadKey: { in: retryable.slice(i, i + 500).map((object) => object.key) }, analyses: { some: { status: "FAILED" } } }, select: { uploadKey: true },
    });
    for (const r of repos) if (r.uploadKey) inUse.add(r.uploadKey);
  }
  let deleted = 0;
  for (const { key } of candidates) {
    if (inUse.has(key)) continue;
    await storage.deleteUpload(key);
    deleted++;
  }
  return { kept: candidates.length - deleted, deleted };
}

/** Runs the sweep now and then every UPLOAD_SWEEP_INTERVAL_MS; returns a function that stops it. */
export function scheduleUploadSweep(prisma: Pick<PrismaClient, "repository">, storage: ArtifactStore, log: Logger): () => void {
  const run = () =>
    sweepOrphanedUploads(prisma, storage)
      .then((r) => {
        if (r.deleted) log.info(r, "deleted archives of deleted analyses");
      })
      .catch((err) => log.warn({ err }, "upload sweep failed"));
  void run();
  const timer = setInterval(run, UPLOAD_SWEEP_INTERVAL_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
