import type { PrismaClient } from "@pd/db";
import type { AnalysisJob, EngineeringJob } from "@pd/shared";
import type { Logger } from "@pd/shared/logger";

const INTERVAL_MS = 60_000;
const GRACE_MS = 30_000;
type Queues = {
  analysis?: { add(name: string, data: AnalysisJob, options: { jobId: string; attempts: number; removeOnComplete: { count: number }; removeOnFail: { count: number } }): Promise<unknown> };
  engineering?: { add(name: string, data: EngineeringJob, options: { jobId: string; attempts: number; removeOnComplete: { count: number }; removeOnFail: { count: number } }): Promise<unknown> };
};

/**
 * Recover the DB-create/Redis-publish crash window using durable pending records.
 * Existing BullMQ IDs deduplicate redelivery; model/approval states are never reset.
 * Never replay TESTING/INSTALLING: execution recovery requires stronger leases.
 */
export async function reconcileQueuedJobs(prisma: Pick<PrismaClient, "analysis" | "engineeringPlan" | "engineeringRun">, queues: Queues, now = Date.now()) {
  const before = new Date(now - GRACE_MS);
  const options = (jobId: string) => ({ jobId, attempts: 1, removeOnComplete: { count: 1000 }, removeOnFail: { count: 5000 } });
  let submitted = 0;
  if (queues.analysis) {
    const analyses = await prisma.analysis.findMany({ where: { status: "QUEUED", createdAt: { lt: before } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 100, select: { id: true } });
    for (const row of analyses) { await queues.analysis.add("analyze", { analysisId: row.id }, options(row.id)); submitted++; }
  }
  if (queues.engineering) {
    const plans = await prisma.engineeringPlan.findMany({ where: { status: "PENDING", createdAt: { lt: before } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 100, select: { id: true } });
    for (const row of plans) { await queues.engineering.add("plan", { type: "plan", planId: row.id }, options(`plan-${row.id}`)); submitted++; }
    const runs = await prisma.engineeringRun.findMany({ where: { status: "QUEUED", createdAt: { lt: before }, plan: { approvedAt: { not: null } } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 100, select: { id: true } });
    for (const row of runs) { await queues.engineering.add("run", { type: "run", runId: row.id, phase: "start" }, options(`run-${row.id}-start`)); submitted++; }
  }
  return submitted;
}

export function scheduleQueueReconciliation(prisma: PrismaClient, queues: Queues, log: Logger) {
  let running = false;
  let stopped = false;
  let pending: Promise<void> = Promise.resolve();
  const run = () => {
    if (running || stopped) return;
    running = true;
    pending = reconcileQueuedJobs(prisma, queues).then((submitted) => { if (submitted) log.debug({ submitted }, "reconciled pending jobs"); })
      .catch((err) => log.warn({ err }, "queue reconciliation failed"))
      .finally(() => { running = false; });
  };
  run();
  const timer = setInterval(run, INTERVAL_MS);
  timer.unref?.();
  return async () => { stopped = true; clearInterval(timer); await pending; };
}
