import "server-only";
import { ANALYZER_VERSION } from "@pd/analyzer";
import { getPrisma, type PrismaClient } from "@pd/db";
import { ACTIVE_RUN_STATUSES, AppError, type AnalysisMode } from "@pd/shared";
import { createLogger } from "@pd/shared/logger";
import { enqueueAnalysis } from "../queue";
import { getArtifactStore } from "../storage";

const log = createLogger("repository-service");
type Page = { page: number; pageSize: number };

async function ownedRepository(prisma: PrismaClient, userId: string, id: string) {
  const repo = await prisma.repository.findFirst({ where: { id, userId }, select: { id: true, name: true, source: true, uploadKey: true } });
  if (!repo) throw new AppError("NOT_FOUND", "Repository not found");
  return repo;
}

export async function repositoryHistory(userId: string, id: string, page: Page) {
  const prisma = getPrisma();
  const repository = await ownedRepository(prisma, userId, id);
  const where = { repositoryId: id, repository: { userId } };
  const [total, items] = await Promise.all([
    prisma.analysis.count({ where }),
    prisma.analysis.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page.page - 1) * page.pageSize, take: page.pageSize,
      select: { id: true, status: true, stage: true, progress: true, mode: true, commitSha: true, analyzerVersion: true, healthScore: true, error: true, createdAt: true, finishedAt: true } }),
  ]);
  return { repository: { id: repository.id, name: repository.name, source: repository.source }, items, total, ...page };
}

/** Retry creates a new analysis, preserving the failed attempt and its history. */
export async function retryAnalysis(userId: string, analysisId: string) {
  const prisma = getPrisma();
  const original = await prisma.analysis.findFirst({ where: { id: analysisId, repository: { userId } }, select: { status: true, mode: true, commitSha: true, repositoryId: true, repository: { select: { source: true, uploadKey: true } } } });
  if (!original) throw new AppError("NOT_FOUND", "Analysis not found");
  if (original.status !== "FAILED") throw new AppError("CONFLICT", "Only failed analyses can be retried");
  if (original.repository.source === "ZIP") {
    const key = original.repository.uploadKey;
    if (!key || !await getArtifactStore().hasUpload(key)) {
      throw new AppError("CONFLICT", "The uploaded archive is no longer available; upload the project again");
    }
  }
  return enqueueNewAnalysis(prisma, original.repositoryId, original.mode, original.commitSha ?? undefined);
}

async function enqueueNewAnalysis(prisma: PrismaClient, repositoryId: string, mode: AnalysisMode, commitSha?: string) {
  const row = await prisma.analysis.create({ data: { repositoryId, mode, analyzerVersion: ANALYZER_VERSION, ...(commitSha ? { commitSha } : {}) }, select: { id: true } });
  try { await enqueueAnalysis(row.id); }
  catch (err) {
    await prisma.analysis.update({ where: { id: row.id }, data: { status: "FAILED", error: "Could not queue the analysis. Please try again.", finishedAt: new Date() } });
    throw err;
  }
  return { analysisId: row.id, status: "queued" as const };
}

/** Cascade removes findings, plans, runs and snapshots. Never remove live work. */
export async function deleteRepository(userId: string, id: string) {
  const prisma = getPrisma();
  const deleted = await prisma.$transaction(async (tx) => {
    const repo = await tx.repository.findFirst({ where: { id, userId }, select: { id: true, uploadKey: true } });
    if (!repo) throw new AppError("NOT_FOUND", "Repository not found");
    const result = await tx.repository.deleteMany({ where: { id, userId, analyses: { none: { OR: [
      { status: { in: ["QUEUED", "RUNNING"] } },
      { engineeringTasks: { some: { plans: { some: { OR: [
        { status: { in: ["PENDING", "RUNNING"] } },
        { runs: { some: { status: { in: [...ACTIVE_RUN_STATUSES, "AWAITING_APPROVAL"] } } } },
      ] } } } } },
    ] } } } });
    if (result.count !== 1) throw new AppError("CONFLICT", "Wait for active analyses and plans to finish, and cancel open engineering runs before deleting this repository");
    return repo;
  }, { isolationLevel: "Serializable" });
  if (deleted.uploadKey) {
    // DB deletion is durable even if storage is temporarily unavailable; the orphan sweep retries cleanup.
    await getArtifactStore().deleteUpload(deleted.uploadKey).catch((err) => log.warn({ repositoryId: id, code: (err as NodeJS.ErrnoException).code }, "archive cleanup deferred to sweep"));
  }
  return { deleted: true };
}
